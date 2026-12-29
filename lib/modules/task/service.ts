import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { notify } from "@/lib/modules/notification/service";
import { enqueueWebhookEvent } from "@/lib/modules/webhook/service";
import { resolveTaskPhase } from "@/lib/modules/phase/service";
import { listWorkflows } from "@/lib/modules/workflow/service";
import type { Role } from "@/lib/modules/permissions";
import { statusForPhase } from "@/lib/modules/phase/task-phases";
import { computeOrderUpdates, isCompleteOrderSet } from "@/lib/modules/workspace/reorder";
import { DEFAULT_TASK_STATUS } from "./constants";
import {
  addDays,
  daysBetween,
  nextOccurrenceKey,
  parseRecurrenceRule,
  utcKeyOf,
  type RecurrenceRule,
} from "./recurrence";
import type {
  CreateTaskInput,
  UpdateTaskInput,
} from "./schemas";

export class TaskDependencyError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "DUPLICATE" | "CYCLE",
  ) {
    super(message);
    this.name = "TaskDependencyError";
  }
}

export class TaskError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "INVALID_ORDER_SET",
  ) {
    super(message);
    this.name = "TaskError";
  }
}

function notFound(entity: string): never {
  throw new TaskError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

function assertCompleteOrderSet(currentIds: string[], orderedIds: string[]) {
  if (!isCompleteOrderSet(currentIds, orderedIds)) {
    throw new TaskError(
      "A lista enviada para reordenar precisa conter exatamente os itens atuais, sem faltar nem repetir.",
      "INVALID_ORDER_SET",
    );
  }
}

async function assertListInOrg(organizationId: string, workflowId: string) {
  const list = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    select: { id: true },
  });
  if (!list) notFound("List");
}

async function assertAssigneeInOrg(organizationId: string, userId: string) {
  const member = await db.organizationMember.findFirst({
    where: { organizationId, userId },
    select: { id: true },
  });
  if (!member) notFound("Responsável");
}

async function assertParentTaskInList(
  organizationId: string,
  workflowId: string,
  parentTaskId: string,
) {
  const parent = await db.task.findFirst({
    where: { id: parentTaskId, organizationId, workflowId },
    select: { id: true },
  });
  if (!parent) notFound("Task pai");
}

const ASSIGNEE_SELECT = { id: true, name: true, email: true } as const;

/**
 * Tasks top-level (`parentTaskId: null`) de uma List, já agrupadas
 * por status — uma query só, usada tanto pelo Kanban quanto pela
 * Lista (achatamento do mesmo resultado). Atende ao critério de
 * aceite "task criada/editada na Lista aparece no Kanban e
 * vice-versa, sem duplicação de registro".
 */
export async function listTasksByStatus(organizationId: string, workflowId: string) {
  await assertListInOrg(organizationId, workflowId);
  return db.task.findMany({
    where: { organizationId, workflowId, parentTaskId: null },
    orderBy: { order: "asc" },
    include: {
      assignee: { select: ASSIGNEE_SELECT },
      _count: { select: { subtasks: true } },
    },
  });
}

export async function createTask(organizationId: string, input: CreateTaskInput) {
  await assertListInOrg(organizationId, input.workflowId);
  if (input.parentTaskId) {
    await assertParentTaskInList(organizationId, input.workflowId, input.parentTaskId);
  }
  if (input.assigneeId) {
    await assertAssigneeInOrg(organizationId, input.assigneeId);
  }

  const last = await db.task.findFirst({
    where: { workflowId: input.workflowId, parentTaskId: input.parentTaskId ?? null },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  return db.$transaction(async (tx) => {
    const phase = await resolveTaskPhase(tx, organizationId, input.workflowId, {
      phaseId: input.phaseId,
      status: input.status,
      fallback: DEFAULT_TASK_STATUS,
    });
    const task = await tx.task.create({
      data: {
        organizationId,
        workflowId: input.workflowId,
        phaseId: phase.id,
        parentTaskId: input.parentTaskId ?? null,
        title: input.title,
        description: input.description ?? null,
        status: statusForPhase(phase.semantic),
        priority: input.priority ?? null,
        assigneeId: input.assigneeId ?? null,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        startDate: input.startDate ? new Date(input.startDate) : null,
        isMilestone: input.isMilestone ?? false,
        recurrence: toRecurrenceJson(input.recurrence),
        order: (last?.order ?? -1) + 1,
      },
      include: { assignee: { select: ASSIGNEE_SELECT } },
    });
    await enqueueWebhookEvent(tx, organizationId, "task.created", taskEventData(task));
    return task;
  });
}

/** Campos enviados em eventos de webhook sobre uma tarefa. */
function taskEventData(task: { id: string; workflowId: string; title: string; status: string }) {
  return { taskId: task.id, workflowId: task.workflowId, title: task.title, status: task.status };
}

export async function updateTask(
  organizationId: string,
  id: string,
  input: UpdateTaskInput,
  actorId?: string | null,
) {
  const existing = await db.task.findFirst({
    where: { id, organizationId },
    select: { workflowId: true, title: true, assigneeId: true, status: true, phaseId: true },
  });
  if (!existing) notFound("Task");

  if (input.assigneeId) {
    await assertAssigneeInOrg(organizationId, input.assigneeId);
  }

  return db.$transaction(async (tx) => {
    const phase =
      input.status !== undefined || input.phaseId !== undefined
        ? await resolveTaskPhase(tx, organizationId, existing.workflowId, {
            phaseId: input.phaseId,
            status: input.status,
          })
        : null;
    const wasDone = await isDonePhase(tx, existing.phaseId, existing.status);
    const nowDone = phase ? phase.isFinal : wasDone;
    const updated = await writeTaskUpdate(tx, organizationId, id, input, phase);
    // Fase 7: concluir uma tarefa recorrente cria a próxima ocorrência.
    if (nowDone && !wasDone) {
      await spawnNextOccurrence(tx, organizationId, updated);
      await enqueueWebhookEvent(tx, organizationId, "task.completed", taskEventData(updated));
    }
    // Atribuição nova avisa o novo responsável (ninguém avisa a si mesmo).
    if (input.assigneeId && input.assigneeId !== existing.assigneeId) {
      const actor = actorId
        ? await tx.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } })
        : null;
      await notify(tx, {
        organizationId,
        recipientIds: [input.assigneeId],
        kind: "ASSIGNED",
        entityType: "TASK",
        entityId: id,
        actorId: actorId ?? null,
        message: `${actor?.name ?? actor?.email ?? "Alguém"} atribuiu você à tarefa "${existing.title}"`,
      });
    }
    return updated;
  });
}

/** A tarefa está numa fase de conclusão? Tarefas antigas sem fase usam o status. */
async function isDonePhase(
  tx: Prisma.TransactionClient,
  phaseId: string | null,
  status: string,
): Promise<boolean> {
  if (!phaseId) return status === "done";
  const phase = await tx.pipelinePhase.findUnique({ where: { id: phaseId }, select: { isFinal: true } });
  return phase ? phase.isFinal : status === "done";
}

async function writeTaskUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
  input: UpdateTaskInput,
  phase: { id: string; semantic: string } | null = null,
) {
  const { count } = await tx.task.updateMany({
    where: { id, organizationId },
    data: {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.description !== undefined && { description: input.description }),
      ...(phase && { phaseId: phase.id, status: statusForPhase(phase.semantic) }),
      ...(input.priority !== undefined && { priority: input.priority }),
      ...(input.assigneeId !== undefined && { assigneeId: input.assigneeId }),
      ...(input.dueDate !== undefined && {
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
      }),
      ...(input.startDate !== undefined && {
        startDate: input.startDate ? new Date(input.startDate) : null,
      }),
      ...(input.isMilestone !== undefined && { isMilestone: input.isMilestone }),
      ...(input.recurrence !== undefined && { recurrence: toRecurrenceJson(input.recurrence) }),
    },
  });
  if (count === 0) notFound("Task");
  return tx.task.findUniqueOrThrow({
    where: { id },
    include: { assignee: { select: ASSIGNEE_SELECT } },
  });
}

/**
 * Grava datas de várias tarefas numa só transação (Gantt arrastável). Se uma
 * delas não existir nesta organização, nada é gravado.
 */
export async function moveTaskDates(
  organizationId: string,
  moves: { id: string; startDate?: string | null; dueDate?: string | null }[],
) {
  return db.$transaction(async (tx) => {
    for (const m of moves) {
      const { count } = await tx.task.updateMany({
        where: { id: m.id, organizationId },
        data: {
          ...(m.startDate !== undefined && { startDate: m.startDate ? new Date(m.startDate) : null }),
          ...(m.dueDate !== undefined && { dueDate: m.dueDate ? new Date(m.dueDate) : null }),
        },
      });
      if (count === 0) notFound("Task");
    }
    return { updated: moves.length };
  });
}

/** Mover card entre colunas do Kanban — só muda `status`. */
/**
 * Move a tarefa de fase. Aceita o status (compatível com API e testes antigos)
 * ou a fase explícita. Entrar numa fase de conclusão dispara recorrência e webhook.
 */
export async function moveTask(
  organizationId: string,
  id: string,
  target: string | { status?: string; phaseId?: string },
) {
  const input = typeof target === "string" ? { status: target } : target;
  return db.$transaction(async (tx) => {
    const previous = await tx.task.findFirst({
      where: { id, organizationId },
      select: { status: true, phaseId: true, workflowId: true },
    });
    if (!previous) notFound("Task");
    const phase = await resolveTaskPhase(tx, organizationId, previous.workflowId, input);
    const wasDone = await isDonePhase(tx, previous.phaseId, previous.status);
    await tx.task.updateMany({
      where: { id, organizationId },
      data: { phaseId: phase.id, status: statusForPhase(phase.semantic) },
    });
    if (phase.isFinal && !wasDone) {
      const row = await tx.task.findUniqueOrThrow({ where: { id } });
      await spawnNextOccurrence(tx, organizationId, row);
      await enqueueWebhookEvent(tx, organizationId, "task.completed", taskEventData(row));
    }
    return tx.task.findUniqueOrThrow({
      where: { id },
      include: { assignee: { select: ASSIGNEE_SELECT } },
    });
  });
}

/** Regra de recorrência para JSON do Prisma. null apaga a regra (encerra). */
function toRecurrenceJson(
  value: RecurrenceRule | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return { ...value } as Prisma.InputJsonObject;
}

type SpawnSource = {
  id: string;
  organizationId: string;
  workflowId: string;
  parentTaskId: string | null;
  title: string;
  description: string | null;
  priority: string | null;
  assigneeId: string | null;
  dueDate: Date | null;
  startDate: Date | null;
  isMilestone: boolean;
  recurrence: Prisma.JsonValue;
};

/**
 * Cria a próxima ocorrência de uma tarefa recorrente concluída, na mesma
 * transação. A reivindicação é condicional (recurrenceSpawnedId nulo): se a
 * tarefa for concluída de novo, ou por outra requisição simultânea, nada é
 * duplicado. Pausada ou sem regra: não faz nada.
 */
async function spawnNextOccurrence(
  tx: Prisma.TransactionClient,
  organizationId: string,
  task: SpawnSource,
): Promise<string | null> {
  const rule = parseRecurrenceRule(task.recurrence);
  if (!rule || rule.paused) return null;

  // Sem data, a base é o dia da conclusão.
  const baseKey = task.dueDate ? utcKeyOf(task.dueDate) : utcKeyOf(new Date());
  const nextKey = nextOccurrenceKey(rule, baseKey);
  const delta = daysBetween(baseKey, nextKey);
  const nextId = randomUUID();

  const { count } = await tx.task.updateMany({
    where: { id: task.id, organizationId, recurrenceSpawnedId: null },
    data: { recurrenceSpawnedId: nextId },
  });
  if (count === 0) return null;

  const last = await tx.task.findFirst({
    where: { workflowId: task.workflowId, parentTaskId: task.parentTaskId },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  const spawnPhase = await resolveTaskPhase(tx, organizationId, task.workflowId, {
    status: "todo",
    fallback: "todo",
  });
  await tx.task.create({
    data: {
      id: nextId,
      organizationId,
      workflowId: task.workflowId,
      parentTaskId: task.parentTaskId,
      title: task.title,
      description: task.description,
      phaseId: spawnPhase.id,
      status: statusForPhase(spawnPhase.semantic),
      priority: task.priority,
      assigneeId: task.assigneeId,
      dueDate: new Date(`${nextKey}T00:00:00.000Z`),
      startDate: task.startDate
        ? new Date(`${addDays(utcKeyOf(task.startDate), delta)}T00:00:00.000Z`)
        : null,
      isMilestone: task.isMilestone,
      recurrence: { ...rule } as Prisma.InputJsonObject,
      order: (last?.order ?? -1) + 1,
    },
  });
  return nextId;
}

/** Reordena as tasks top-level de uma List (view Lista). */
export async function reorderTasks(
  organizationId: string,
  workflowId: string,
  orderedIds: string[],
) {
  await assertListInOrg(organizationId, workflowId);
  const current = await db.task.findMany({
    where: { organizationId, workflowId, parentTaskId: null },
    select: { id: true },
  });
  assertCompleteOrderSet(current.map((t) => t.id), orderedIds);
  const updates = computeOrderUpdates(orderedIds);
  await db.$transaction(
    updates.map(({ id, order }) =>
      db.task.updateMany({
        where: { id, organizationId, workflowId, parentTaskId: null },
        data: { order },
      }),
    ),
  );
}

export async function deleteTask(organizationId: string, id: string) {
  const { count } = await db.task.deleteMany({ where: { id, organizationId } });
  if (count === 0) notFound("Task");
}

/** Task com subtarefas e responsável — comentários/anexos vêm pelo módulo polimórfico. */
export async function getTaskWithDetails(organizationId: string, id: string) {
  const task = await db.task.findFirst({
    where: { id, organizationId },
    include: {
      assignee: { select: ASSIGNEE_SELECT },
      subtasks: {
        orderBy: { order: "asc" },
        include: { assignee: { select: ASSIGNEE_SELECT } },
      },
    },
  });
  if (!task) notFound("Task");
  return task;
}

// ── Fase 4 (Projetos): dependências e Gantt ─────────────────────────

/**
 * Tasks top-level de uma List com o que o Gantt precisa: datas,
 * marco e dependências (predecessoras/sucessoras, id+title só — o
 * resto vem do próprio array de tasks). Reaproveita a mesma tabela
 * do Kanban/Lista, sem duplicar dado.
 */
/** Todas as tarefas da lista, inclusive subtarefas. Só para exportação. */
export async function listAllTasksForExport(organizationId: string, workflowId: string) {
  await assertListInOrg(organizationId, workflowId);
  return db.task.findMany({
    where: { organizationId, workflowId },
    orderBy: [{ parentTaskId: "asc" }, { order: "asc" }],
    include: { assignee: { select: ASSIGNEE_SELECT } },
  });
}

export async function listTasksForGantt(organizationId: string, workflowId: string) {
  await assertListInOrg(organizationId, workflowId);
  return db.task.findMany({
    where: { organizationId, workflowId, parentTaskId: null },
    orderBy: { order: "asc" },
    include: {
      assignee: { select: ASSIGNEE_SELECT },
      predecessorOf: { select: { id: true, successorId: true } },
      successorOf: { select: { id: true, predecessorId: true } },
    },
  });
}

async function assertTaskInOrg(organizationId: string, taskId: string) {
  const task = await db.task.findFirst({ where: { id: taskId, organizationId }, select: { id: true } });
  if (!task) notFound("Task");
}

/**
 * Detecta se adicionar predecessor->successor fecharia um ciclo:
 * percorre, a partir do sucessor, as dependências existentes
 * (sucessor -> seus sucessores -> ...) e verifica se o predecessor é
 * alcançável — nesse caso o predecessor já depende (transitivamente)
 * do sucessor, e a nova aresta fecharia um laço.
 */
async function wouldCreateCycle(
  organizationId: string,
  predecessorId: string,
  successorId: string,
): Promise<boolean> {
  const visited = new Set<string>([successorId]);
  let frontier = [successorId];
  while (frontier.length > 0) {
    const edges = await db.taskDependency.findMany({
      where: { organizationId, predecessorId: { in: frontier } },
      select: { successorId: true },
    });
    const next: string[] = [];
    for (const e of edges) {
      if (e.successorId === predecessorId) return true;
      if (!visited.has(e.successorId)) {
        visited.add(e.successorId);
        next.push(e.successorId);
      }
    }
    frontier = next;
  }
  return false;
}

export async function addDependency(organizationId: string, predecessorId: string, successorId: string) {
  await assertTaskInOrg(organizationId, predecessorId);
  await assertTaskInOrg(organizationId, successorId);

  const existing = await db.taskDependency.findUnique({
    where: { predecessorId_successorId: { predecessorId, successorId } },
  });
  if (existing) {
    throw new TaskDependencyError("Essa dependência já existe.", "DUPLICATE");
  }
  if (await wouldCreateCycle(organizationId, predecessorId, successorId)) {
    throw new TaskDependencyError(
      "Essa dependência criaria um ciclo (a task já depende, direta ou indiretamente, desta sucessora).",
      "CYCLE",
    );
  }
  return db.taskDependency.create({
    data: { organizationId, predecessorId, successorId },
  });
}

export async function removeDependency(organizationId: string, id: string) {
  const { count } = await db.taskDependency.deleteMany({ where: { id, organizationId } });
  if (count === 0) throw new TaskDependencyError("Dependência não encontrada.", "NOT_FOUND");
}

/**
 * Carga de trabalho: contagem de tasks ativas (não concluídas) por
 * responsável na organização, agrupada por prioridade — visão
 * simples sem exigir campo de estimativa de horas (que não existe
 * no modelo hoje; ver CONTEXTO.MD).
 */
/** Carga de trabalho: só tarefas de workflows que quem consulta vê (mesma regra das listas). */
export async function getWorkloadSummary(organizationId: string, viewer: { userId: string; role: Role }) {
  const members = await db.organizationMember.findMany({
    where: { organizationId },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  const visible = await listWorkflows(organizationId, viewer);
  const tasks = await db.task.findMany({
    where: {
      organizationId,
      status: { not: "done" },
      assigneeId: { not: null },
      workflowId: { in: visible.map((w) => w.id) },
    },
    select: { assigneeId: true, priority: true, status: true, dueDate: true, title: true, id: true },
  });
  return members.map(({ user }) => ({
    user,
    tasks: tasks.filter((t) => t.assigneeId === user.id),
  }));
}
