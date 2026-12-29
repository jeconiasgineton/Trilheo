"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { requirePermission, type Action, type Role } from "@/lib/modules/permissions";
import { assertTargetAction, canViewTarget } from "@/lib/modules/workspace/access";
import { db } from "@/lib/db";
import { dispatchAfter } from "@/lib/modules/webhook/service";
import * as service from "./service";
import { TaskError, TaskDependencyError } from "./service";
import {
  addDependencySchema,
  createTaskSchema,
  moveTaskSchema,
  moveTaskDatesSchema,
  removeDependencySchema,
  reorderTasksSchema,
  updateTaskSchema,
} from "./schemas";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

type Session = { organizationId: string; role: Role; id: string };

/**
 * Ação sobre um alvo (workflow ou tarefa): exige `action` no workspace do alvo,
 * com o papel efetivo da pessoa nele (ver workspace/access.ts).
 */
function onTarget(session: Session, target: { workflowId: string } | { taskId: string }, action: Action) {
  return assertTargetAction(session.organizationId, { userId: session.id, role: session.role }, target, action);
}

/** Leitura de um alvo: a pessoa precisa ver o workspace dele. */
async function requireRead(session: Session, target: { workflowId: string } | { taskId: string }) {
  if (!(await canViewTarget(session.organizationId, { userId: session.id, role: session.role }, target))) {
    throw new TaskError("Tarefa não encontrada.", "NOT_FOUND");
  }
}

/**
 * `task:assign` (LIDER+) é checado além de `task:create`/`task:update`
 * sempre que `assigneeId` é definido — definir responsável é uma
 * ação de coordenação (ver CONTEXTO.MD). A UI desabilita o select
 * para papéis menores, mas o action revalida (defesa em profundidade).
 */
async function withSession<T>(
  run: (session: { organizationId: string; role: Role; id: string }) => Promise<T>,
): Promise<ActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return { ok: false, error: "Sessão expirada. Faça login novamente." };
  }
  try {
    const data = await run(session.user);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof TaskError || err instanceof TaskDependencyError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

export async function createTaskAction(formData: unknown) {
  const parsed = createTaskSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    const target = { workflowId: parsed.data.workflowId };
    await onTarget(session, target, "task:create");
    if (parsed.data.assigneeId) await onTarget(session, target, "task:assign");
    return dispatchAfter(session.organizationId, service.createTask(session.organizationId, parsed.data));
  });
}

export async function updateTaskAction(formData: unknown) {
  const parsed = updateTaskSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    const target = { taskId: parsed.data.id };
    await onTarget(session, target, "task:update");
    if (parsed.data.assigneeId !== undefined) await onTarget(session, target, "task:assign");
    return dispatchAfter(
      session.organizationId,
      service.updateTask(session.organizationId, parsed.data.id, parsed.data, session.id),
    );
  });
}

export async function moveTaskDatesAction(formData: unknown) {
  const parsed = moveTaskDatesSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    for (const move of parsed.data.moves) await onTarget(session, { taskId: move.id }, "task:update");
    return service.moveTaskDates(session.organizationId, parsed.data.moves);
  });
}

export async function moveTaskAction(formData: unknown) {
  const parsed = moveTaskSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await onTarget(session, { taskId: parsed.data.id }, "task:update");
    const organizationId = session.organizationId;
    return dispatchAfter(organizationId, service.moveTask(organizationId, parsed.data.id, {
      status: parsed.data.status,
      phaseId: parsed.data.phaseId,
    }));
  });
}

export async function reorderTasksAction(formData: unknown) {
  const parsed = reorderTasksSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await onTarget(session, { workflowId: parsed.data.workflowId }, "task:reorder");
    return service.reorderTasks(session.organizationId, parsed.data.workflowId, parsed.data.orderedIds);
  });
}

export async function deleteTaskAction(id: string) {
  return withSession(async (session) => {
    await onTarget(session, { taskId: id }, "task:delete");
    return service.deleteTask(session.organizationId, id);
  });
}

/** Task + subtarefas + responsável, escopado pela sessão — usado pelos diálogos de edição. */
export async function getTaskDetailAction(id: string) {
  return withSession(async (session) => {
    await requireRead(session, { taskId: id });
    return service.getTaskWithDetails(session.organizationId, id);
  });
}

// ── Fase 4 (Projetos): dependências, Gantt, workload ─────────────────

export async function getTasksForGanttAction(workflowId: string) {
  return withSession(async (session) => {
    await requireRead(session, { workflowId });
    return service.listTasksForGantt(session.organizationId, workflowId);
  });
}

export async function addDependencyAction(formData: unknown) {
  const parsed = addDependencySchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await onTarget(session, { taskId: parsed.data.predecessorId }, "task:update");
    await onTarget(session, { taskId: parsed.data.successorId }, "task:update");
    return service.addDependency(session.organizationId, parsed.data.predecessorId, parsed.data.successorId);
  });
}

export async function removeDependencyAction(formData: unknown) {
  const parsed = removeDependencySchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    const dep = await db.taskDependency.findFirst({
      where: { id: parsed.data.id, organizationId: session.organizationId },
      select: { predecessorId: true, successorId: true },
    });
    if (!dep) throw new TaskDependencyError("Dependência não encontrada.", "NOT_FOUND");
    await onTarget(session, { taskId: dep.predecessorId }, "task:update");
    await onTarget(session, { taskId: dep.successorId }, "task:update");
    return service.removeDependency(session.organizationId, parsed.data.id);
  });
}

export async function getWorkloadSummaryAction() {
  return withSession((session) =>
    service.getWorkloadSummary(session.organizationId, { userId: session.id, role: session.role }),
  );
}
