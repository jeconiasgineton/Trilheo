import { Prisma, type WorkflowAutomation } from "@prisma/client";
import { DEFAULT_TASK_PHASES, statusForPhase } from "@/lib/modules/phase/task-phases";
import { db } from "@/lib/db";
import type { PhaseDeleteSummary } from "@/lib/modules/phase/delete-confirmation";
import { assertAreaInOrg, getViewerGroups } from "@/lib/modules/access/service";
import {
  canSeeWorkspace,
  effectiveWorkspaceRole,
  joinWorkspaceOfFolder,
  workspaceIdOf,
  visibleWorkspaceIds,
  type WorkspaceTarget,
} from "@/lib/modules/workspace/access";
import {
  idleTriggerKey,
  isCompareOp,
  isIdleFor,
  conditionMatches,
  conditionsMatch,
  fieldTriggerOf,
  isPermutationOf,
  MAX_CONDITIONS,
  OPS_BY_FIELD_TYPE,
  originStageIdOf,
  type FieldTrigger,
  type StoredCondition,
  type FlagColor,
} from "./automations";
import {
  assertTemplateVisible,
  countTemplatesInOrg,
  createSubmissionInTx,
  FormError,
  listCaseSubmissions,
  listTemplateSummaries,
  visibleTemplateIds,
} from "@/lib/modules/forms/service";
import { can, type Role } from "@/lib/modules/permissions";
import {
  buildCaseKey,
  missingRequiredTemplates,
  planMove,
  type MoveErrorCode,
  type MoveRules,
} from "./rules";
import { daysSince } from "./stalled";
import type {
  CreateAutomationInput,
  UpdateAutomationInput,
  CreateStageInput,
  CreateWorkflowInput,
  ReorderStagesInput,
  SetStageFormsInput,
  StartCaseInput,
  SubmitCaseFormInput,
  UpdateStageInput,
  UpdateWorkflowInput,
} from "./schemas";

export type Viewer = { userId: string; role: Role };

export class WorkflowError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "NOT_FOUND"
      | "INVALID"
      | "FORBIDDEN"
      | "HAS_CASES"
      | "CASE_COMPLETED"
      | "CASE_OPEN"
      | "FORM_NOT_IN_STAGE"
      | "REQUIREMENTS_PENDING"
      | "NOT_LAST_STAGE"
      | "DUPLICATE_KEY"
      | "CONFLICT"
      | MoveErrorCode,
  ) {
    super(message);
    this.name = "WorkflowError";
  }
}

const MOVE_ERROR_MESSAGES: Record<MoveErrorCode, string> = {
  UNKNOWN_STAGE: "Etapa não pertence a este workflow.",
  SAME_STAGE: "O caso já está nesta etapa.",
  BACKWARD_NOT_ALLOWED: "Este workflow não permite voltar casos para etapas anteriores.",
  SKIP_NOT_ALLOWED: "Este workflow não permite pular etapas.",
  REOPEN_NOT_ALLOWED: "Este workflow não permite reabrir casos concluídos.",
};

function notFound(entity: string): never {
  throw new WorkflowError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

function requireCan(role: Role, action: Parameters<typeof can>[1]) {
  if (!can(role, action)) {
    throw new WorkflowError("Você não tem permissão para esta ação.", "FORBIDDEN");
  }
}

// ── Visibilidade ─────────────────────────────────────────────────────
// Workflows ainda não têm grant próprio por grupo. Enquanto isso, o
// critério é a área: gestor vê tudo; os demais veem workflows sem área
// (se pertencerem a algum grupo) ou da área de um dos seus grupos.

async function viewerGroupAreas(organizationId: string, userId: string) {
  const groups = await getViewerGroups(organizationId, userId);
  return groups.map((g) => g.areaId);
}

function isWorkflowVisibleTo(
  workflow: { areaId: string | null },
  viewer: Viewer,
  groupAreas: (string | null)[],
): boolean {
  if (can(viewer.role, "workflow:manage")) return true;
  if (groupAreas.length === 0) return false;
  if (workflow.areaId === null) return true;
  return groupAreas.includes(workflow.areaId);
}

/**
 * Workspace do workflow precisa estar visível para a pessoa (ver workspace/access.ts):
 * sem vínculo com o workspace, o workflow não aparece nem abre por link direto.
 */
async function workspaceVisibleForWorkflow(
  organizationId: string,
  viewer: Viewer,
  workspaceId: string,
): Promise<boolean> {
  return canSeeWorkspace(await visibleWorkspaceIds(organizationId, viewer), workspaceId);
}

/**
 * Ação sobre um alvo do workflow: a permissão é checada no workspace do alvo, com o papel
 * efetivo da pessoa nele (ver workspace/access.ts). Quem não vê o workspace recebe "sem permissão".
 */
async function guardTarget(
  organizationId: string,
  viewer: Viewer,
  target: WorkspaceTarget,
  action: Parameters<typeof can>[1],
) {
  const workspaceId = await workspaceIdOf(organizationId, target);
  if (!workspaceId) notFound("Workflow");
  const role = await effectiveWorkspaceRole(organizationId, viewer, workspaceId);
  if (!role) notFound("Workflow");
  if (!can(role, action)) throw new WorkflowError("Você não tem permissão para esta ação.", "FORBIDDEN");
}

async function loadVisibleWorkflow(organizationId: string, viewer: Viewer, workflowId: string) {
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    include: { folder: { select: { space: { select: { workspaceId: true } } } } },
  });
  if (!workflow) notFound("Workflow");
  const areas = await viewerGroupAreas(organizationId, viewer.userId);
  if (!isWorkflowVisibleTo(workflow, viewer, areas)) notFound("Workflow");
  if (!(await workspaceVisibleForWorkflow(organizationId, viewer, workflow.folder.space.workspaceId))) {
    notFound("Workflow");
  }
  return workflow;
}

// ── Workflow (configuração) ──────────────────────────────────────────

export async function listWorkflows(organizationId: string, viewer: Viewer) {
  const [rows, wsIds] = await Promise.all([
    db.workflow.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        areaId: true,
        isActive: true,
        _count: { select: { stages: true } },
        folder: { select: { space: { select: { workspaceId: true } } } },
      },
    }),
    visibleWorkspaceIds(organizationId, viewer),
  ]);
  const areas = await viewerGroupAreas(organizationId, viewer.userId);
  return rows
    .filter((w) => isWorkflowVisibleTo(w, viewer, areas) && canSeeWorkspace(wsIds, w.folder.space.workspaceId))
    .map(({ folder: _folder, ...w }) => w);
}

/** Tela de configuração (só gestor). Inclui formulários de cada etapa e campos da primeira. */
export async function getWorkflowConfig(organizationId: string, viewer: Viewer, workflowId: string) {
  await guardTarget(organizationId, viewer, { workflowId }, "workflow:manage");
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    include: { folder: { select: { space: { select: { workspaceId: true } } } } },
  });
  if (!workflow) notFound("Workflow");
  if (!(await workspaceVisibleForWorkflow(organizationId, viewer, workflow.folder.space.workspaceId))) {
    notFound("Workflow");
  }
  const [rows, automations] = await Promise.all([
    db.pipelinePhase.findMany({
      where: { pipelineId: workflowId, organizationId },
      orderBy: { order: "asc" },
      include: {
        forms: {
          orderBy: { order: "asc" },
          select: { id: true, templateId: true, required: true, order: true },
        },
        _count: { select: { tasks: true, transitionsFrom: true, transitionsTo: true } },
      },
    }),
    db.workflowAutomation.findMany({
      where: { workflowId, organizationId },
      orderBy: { order: "asc" },
    }),
  ]);
  // Casos na etapa (itemCount) e motivo de bloqueio da exclusão, pela mesma regra de deleteStage.
  const stages = rows.map(({ _count, ...stage }) => ({
    ...stage,
    itemCount: _count.tasks,
    blockedReason:
      stageDeleteBlockReason({
        tasks: _count.tasks,
        transitions: _count.transitionsFrom + _count.transitionsTo,
        referencedByAutomation: automations.some((a) => automationReferencesStage(a, stage.id)),
        isLastStage: rows.length <= 1,
      })?.reason ?? null,
  }));

  const templateIds = [...new Set(stages.flatMap((s) => s.forms.map((f) => f.templateId)))];
  const templates = await listTemplateSummaries(organizationId, templateIds);
  return { workflow: { ...workflow, stages }, templates, automations };
}

/** Quadro do workflow: etapas com casos abertos e contagem de concluídos. */
export async function getBoard(organizationId: string, viewer: Viewer, workflowId: string) {
  const workflow = await loadVisibleWorkflow(organizationId, viewer, workflowId);
  const stages = await db.pipelinePhase.findMany({
    where: { pipelineId: workflowId, organizationId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      order: true,
      color: true,
      forms: {
        orderBy: { order: "asc" },
        select: { templateId: true, required: true, template: { select: { title: true } } },
      },
      tasks: {
        where: { completedAt: null },
        orderBy: { createdAt: "asc" },
        select: { id: true, identifier: true, createdAt: true, updatedAt: true, flagColor: true },
      },
    },
  });
  // Só mostra os formulários que este usuário consegue preencher.
  const visible = await visibleTemplateIds(organizationId, viewer);
  // Dias parado = desde a última movimentação (ou a criação, se nunca foi movido).
  const caseIds = stages.flatMap((s) => s.tasks.map((c) => c.id));
  const lastMoves = caseIds.length
    ? await db.workflowCaseTransition.groupBy({
        by: ["taskId"],
        where: { organizationId, taskId: { in: caseIds } },
        _max: { createdAt: true },
      })
    : [];
  const lastMoveOf = new Map(lastMoves.map((m) => [m.taskId, m._max.createdAt]));
  const now = Date.now();
  const stagesOut = stages.map((stage) => ({
    ...stage,
    forms: visible ? stage.forms.filter((f) => visible.includes(f.templateId)) : stage.forms,
    tasks: stage.tasks.map((c) => ({
      ...c,
      stalledDays: daysSince(lastMoveOf.get(c.id) ?? c.createdAt, now),
    })),
  }));
  const completed = await db.task.count({
    where: { workflowId, organizationId, completedAt: { not: null } },
  });
  const scope = await notificationScope(organizationId, viewer, workflowId);
  const rows = await db.workflowNotification.findMany({
    where: scope,
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      message: true,
      createdAt: true,
      task: { select: { id: true, identifier: true } },
      reads: { where: { userId: viewer.userId }, select: { id: true } },
    },
  });
  const notifications = rows.map(({ reads, ...n }) => ({ ...n, read: reads.length > 0 }));
  const unreadCount = await db.workflowNotification.count({
    where: { ...scope, reads: { none: { userId: viewer.userId } } },
  });
  return { workflow, stages: stagesOut, completedCount: completed, notifications, unreadCount };
}

/**
 * Avisos que este usuário pode ver: gestor vê todos; os demais, só dos seus grupos.
 * Leitura é por pessoa: o mesmo aviso pode estar lido para um e não lido para outro.
 */
async function notificationScope(organizationId: string, viewer: Viewer, workflowId: string) {
  const manager = can(viewer.role, "workflow:manage");
  const groupIds = manager ? null : (await getViewerGroups(organizationId, viewer.userId)).map((g) => g.id);
  return { workflowId, organizationId, ...(groupIds ? { groupId: { in: groupIds } } : {}) };
}

/** Marca como lidos os avisos visíveis do workflow para este usuário. */
export async function markNotificationsRead(organizationId: string, viewer: Viewer, workflowId: string) {
  await loadVisibleWorkflow(organizationId, viewer, workflowId);
  const scope = await notificationScope(organizationId, viewer, workflowId);
  const unread = await db.workflowNotification.findMany({
    where: { ...scope, reads: { none: { userId: viewer.userId } } },
    select: { id: true },
  });
  if (unread.length === 0) return { count: 0 };
  await db.workflowNotificationRead.createMany({
    data: unread.map((n) => ({ organizationId, notificationId: n.id, userId: viewer.userId })),
    skipDuplicates: true,
  });
  return { count: unread.length };
}

/** Pasta usada quando o workflow é criado sem pasta: a primeira da organização, ou uma nova "Geral". */
export async function defaultFolderId(organizationId: string): Promise<string> {
  const existing = await db.folder.findFirst({
    where: { organizationId },
    orderBy: [{ space: { order: "asc" } }, { order: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (existing) return existing.id;
  const workspace = await db.workspace.create({ data: { organizationId, name: "Geral" }, select: { id: true } });
  const space = await db.space.create({
    data: { organizationId, workspaceId: workspace.id, name: "Geral" },
    select: { id: true },
  });
  const folder = await db.folder.create({
    data: { organizationId, spaceId: space.id, name: "Workflows" },
    select: { id: true },
  });
  return folder.id;
}

export async function createWorkflow(organizationId: string, viewer: Viewer, input: CreateWorkflowInput) {
  requireCan(viewer.role, "workflow:manage");
  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);
  const folderId = input.folderId ?? (await defaultFolderId(organizationId));
  const folder = await db.folder.findFirst({ where: { id: folderId, organizationId }, select: { id: true } });
  if (!folder) notFound("Pasta");
  if (!input.folderId) await joinWorkspaceOfFolder(organizationId, folderId, viewer.userId);
  await guardTarget(organizationId, viewer, { folderId }, "workflow:manage");
  return db.$transaction((tx) => insertWorkflow(tx, organizationId, { ...input, folderId }));
}

/**
 * Cria o workflow no fim da pasta, com o pipeline WORKFLOW de mesmo id e as fases padrão
 * (colunas do quadro). Usado pela criação comum e pela criação a partir do espaço.
 */
export async function insertWorkflow(
  tx: Prisma.TransactionClient,
  organizationId: string,
  input: CreateWorkflowInput & { folderId: string },
) {
  const last = await tx.workflow.findFirst({
    where: { organizationId, folderId: input.folderId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  const workflow = await tx.workflow.create({
    data: {
      organizationId,
      folderId: input.folderId,
      order: (last?.order ?? -1) + 1,
      name: input.name,
      description: input.description ?? null,
      areaId: input.areaId ?? null,
      identifierUnique: input.identifierUnique,
      allowBackward: input.allowBackward,
      allowSkipStages: input.allowSkipStages,
      allowReopen: input.allowReopen,
    },
  });
  await tx.pipeline.create({
    data: { id: workflow.id, organizationId, kind: "WORKFLOW", name: workflow.name },
  });
  await tx.pipelinePhase.createMany({
    data: DEFAULT_TASK_PHASES.map((phase, index) => ({
      organizationId,
      pipelineId: workflow.id,
      name: phase.name,
      order: index,
      semantic: phase.semantic,
      isFinal: phase.isFinal,
    })),
  });
  return workflow;
}

/**
 * Campos da chave precisam pertencer a algum formulário da primeira etapa.
 * Também é chamada quando a primeira etapa muda, para não deixar a chave
 * apontando para um campo que saiu do fluxo.
 */
async function assertIdentifierFields(
  organizationId: string,
  workflowId: string,
  identifierFieldIds: string[],
) {
  if (identifierFieldIds.length === 0) return;
  const first = await firstStage(workflowId, organizationId);
  if (!first) throw new WorkflowError("Crie a primeira etapa antes de definir a chave do caso.", "INVALID");
  const forms = await db.workflowStageForm.findMany({
    where: { stageId: first.id, organizationId },
    select: { templateId: true },
  });
  const summaries = await listTemplateSummaries(organizationId, forms.map((f) => f.templateId));
  const fieldIds = new Set(summaries.flatMap((t) => t.fields.map((f) => f.id)));
  const invalid = identifierFieldIds.filter((id) => !fieldIds.has(id));
  if (invalid.length > 0) {
    throw new WorkflowError(
      "Os campos de identificação precisam estar em formulários da primeira etapa.",
      "INVALID",
    );
  }
}

async function firstStage(workflowId: string, organizationId: string) {
  return db.pipelinePhase.findFirst({
    where: { pipelineId: workflowId, organizationId },
    orderBy: { order: "asc" },
    select: { id: true, order: true, semantic: true },
  });
}

export async function updateWorkflow(organizationId: string, viewer: Viewer, input: UpdateWorkflowInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.id }, "workflow:manage");
  const existing = await db.workflow.findFirst({ where: { id: input.id, organizationId } });
  if (!existing) notFound("Workflow");

  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);

  if (input.identifierFieldIds !== undefined) {
    const casesCount = await db.task.count({ where: { workflowId: input.id, organizationId } });
    if (casesCount > 0) {
      throw new WorkflowError(
        "Não é possível mudar a chave do caso porque este workflow já tem casos.",
        "HAS_CASES",
      );
    }
    await assertIdentifierFields(organizationId, input.id, input.identifierFieldIds ?? []);
  }

  const { id, identifierFieldIds, ...rest } = input;
  const identifierData =
    identifierFieldIds === undefined
      ? {}
      : {
          identifierFieldIds:
            identifierFieldIds === null || identifierFieldIds.length === 0
              ? Prisma.DbNull
              : identifierFieldIds,
        };
  return db.$transaction(async (tx) => {
    const updated = await tx.workflow.update({
      where: { id },
      data: { ...rest, ...identifierData },
    });
    if (rest.name !== undefined) {
      await tx.pipeline.updateMany({ where: { id, organizationId }, data: { name: rest.name } });
    }
    return updated;
  });
}

export async function deleteWorkflow(organizationId: string, viewer: Viewer, workflowId: string) {
  await guardTarget(organizationId, viewer, { workflowId }, "workflow:manage");
  const workflow = await db.workflow.findFirst({ where: { id: workflowId, organizationId } });
  if (!workflow) notFound("Workflow");
  const casesCount = await db.task.count({ where: { workflowId, organizationId } });
  if (casesCount > 0) {
    throw new WorkflowError("Este workflow já tem casos. Desative-o em vez de excluir.", "HAS_CASES");
  }
  // Sem casos, não há transições nem itens presos às fases: o pipeline sai junto com as fases.
  await db.$transaction(async (tx) => {
    await tx.workflow.delete({ where: { id: workflowId } });
    await tx.pipeline.deleteMany({ where: { id: workflowId, organizationId, kind: "WORKFLOW" } });
  });
}

// ── Etapas ───────────────────────────────────────────────────────────

export async function createStage(organizationId: string, viewer: Viewer, input: CreateStageInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.workflowId }, "workflow:manage");
  const workflow = await db.workflow.findFirst({ where: { id: input.workflowId, organizationId } });
  if (!workflow) notFound("Workflow");
  const last = await db.pipelinePhase.findFirst({
    where: { pipelineId: input.workflowId, organizationId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  return db.pipelinePhase.create({
    data: {
      organizationId,
      pipelineId: input.workflowId,
      name: input.name,
      color: input.color ?? null,
      order: (last?.order ?? -1) + 1,
    },
  });
}

export async function updateStage(organizationId: string, viewer: Viewer, input: UpdateStageInput) {
  await guardTarget(organizationId, viewer, { phaseId: input.id }, "workflow:manage");
  const stage = await db.pipelinePhase.findFirst({ where: { id: input.id, organizationId, ...WORKFLOW_PHASE } });
  if (!stage) notFound("Etapa");
  const { id, ...data } = input;
  return db.pipelinePhase.update({ where: { id }, data });
}

export async function reorderStages(organizationId: string, viewer: Viewer, input: ReorderStagesInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.workflowId }, "workflow:manage");
  const stages = await db.pipelinePhase.findMany({
    where: { pipelineId: input.workflowId, organizationId },
    select: { id: true },
  });
  const current = new Set(stages.map((s) => s.id));
  const sameSet =
    current.size === input.orderedIds.length &&
    input.orderedIds.every((id) => current.has(id)) &&
    new Set(input.orderedIds).size === input.orderedIds.length;
  if (!sameSet) throw new WorkflowError("A nova ordem precisa listar todas as etapas do workflow.", "INVALID");

  await db.$transaction(
    input.orderedIds.map((id, index) => db.pipelinePhase.update({ where: { id }, data: { order: index } })),
  );
}

/** Motivo que impede excluir a etapa (null quando pode excluir). Usado pela exclusão e pelo resumo. */
/**
 * Motivo de bloqueio da exclusão de uma etapa. Regra única para o resumo da confirmação,
 * a exclusão no servidor e a tela de configuração.
 */
export function stageDeleteBlockReason(input: {
  tasks: number;
  transitions: number;
  referencedByAutomation: boolean;
  isLastStage: boolean;
}): { reason: string; code: "HAS_CASES" | "INVALID" } | null {
  if (input.tasks > 0 || input.transitions > 0) {
    return { reason: "Esta etapa já tem casos ou histórico. Não pode ser excluída.", code: "HAS_CASES" };
  }
  if (input.referencedByAutomation) {
    return { reason: "Uma automação usa esta etapa. Remova ou ajuste a automação antes.", code: "INVALID" };
  }
  if (input.isLastStage) {
    return { reason: "A última etapa não pode ser excluída.", code: "INVALID" };
  }
  return null;
}

/** Indica se a automação lê ou leva casos para a etapa. */
export function automationReferencesStage(
  automation: { triggerConfig: unknown; actionConfig: unknown },
  stageId: string,
): boolean {
  return (
    (automation.triggerConfig as { stageId?: string } | null)?.stageId === stageId ||
    (automation.actionConfig as { targetStageId?: string } | null)?.targetStageId === stageId
  );
}

async function findStageDeleteBlocker(
  organizationId: string,
  stage: { id: string; pipelineId: string },
): Promise<{ reason: string; code: "HAS_CASES" | "INVALID"; casesHere: number } | null> {
  const [casesHere, transitions, stageCount, automations] = await Promise.all([
    db.task.count({ where: { phaseId: stage.id, organizationId } }),
    db.workflowCaseTransition.count({
      where: { organizationId, OR: [{ fromStageId: stage.id }, { toStageId: stage.id }] },
    }),
    db.pipelinePhase.count({ where: { pipelineId: stage.pipelineId, organizationId } }),
    db.workflowAutomation.findMany({
      where: { workflowId: stage.pipelineId, organizationId },
      select: { triggerConfig: true, actionConfig: true },
    }),
  ]);
  const blocked = stageDeleteBlockReason({
    tasks: casesHere,
    transitions,
    referencedByAutomation: automations.some((a) => automationReferencesStage(a, stage.id)),
    isLastStage: stageCount <= 1,
  });
  return blocked ? { ...blocked, casesHere } : null;
}

export async function getStageDeleteSummary(
  organizationId: string,
  viewer: Viewer,
  stageId: string,
): Promise<PhaseDeleteSummary> {
  await guardTarget(organizationId, viewer, { phaseId: stageId }, "workflow:manage");
  const stage = await db.pipelinePhase.findFirst({
    where: { id: stageId, organizationId, ...WORKFLOW_PHASE },
    select: { id: true, name: true, pipelineId: true },
  });
  if (!stage) notFound("Etapa");
  const [blocker, forms] = await Promise.all([
    findStageDeleteBlocker(organizationId, stage),
    db.workflowStageForm.count({ where: { stageId, organizationId } }),
  ]);
  const consequences: string[] = [];
  if (forms > 0) {
    consequences.push(`${forms} formulário(s) deixarão de estar vinculados a esta etapa.`);
  }
  if (!blocker && consequences.length === 0) {
    consequences.push("Nenhum caso está nesta etapa.");
  }
  return {
    phaseName: stage.name,
    blockedReason: blocker?.reason ?? null,
    itemCount: blocker?.casesHere ?? 0,
    itemLabel: "casos",
    consequences,
  };
}

export async function deleteStage(organizationId: string, viewer: Viewer, stageId: string) {
  await guardTarget(organizationId, viewer, { phaseId: stageId }, "workflow:manage");
  const stage = await db.pipelinePhase.findFirst({ where: { id: stageId, organizationId, ...WORKFLOW_PHASE } });
  if (!stage) notFound("Etapa");
  const blocker = await findStageDeleteBlocker(organizationId, stage);
  if (blocker) {
    throw new WorkflowError(blocker.reason, blocker.code);
  }
  await db.pipelinePhase.delete({ where: { id: stageId } });
}

/** Substitui a lista de formulários da etapa (ordem e obrigatoriedade). */
export async function setStageForms(organizationId: string, viewer: Viewer, input: SetStageFormsInput) {
  await guardTarget(organizationId, viewer, { phaseId: input.stageId }, "workflow:manage");
  const stage = await db.pipelinePhase.findFirst({
    where: { id: input.stageId, organizationId, ...WORKFLOW_PHASE },
    select: { id: true, pipelineId: true },
  });
  if (!stage) notFound("Etapa");

  if (input.forms.length > 0) {
    const count = await countTemplatesInOrg(
      organizationId,
      input.forms.map((f) => f.templateId),
    );
    if (count !== input.forms.length) notFound("Formulário");
  }

  // Se esta for a primeira etapa, a chave do caso não pode ficar órfã.
  const first = await firstStage(stage.pipelineId, organizationId);
  if (first?.id === stage.id) {
    const workflow = await db.workflow.findUnique({ where: { id: stage.pipelineId } });
    const ids = (workflow?.identifierFieldIds as string[] | null) ?? [];
    if (ids.length > 0) {
      const templates = await listTemplateSummaries(organizationId, input.forms.map((f) => f.templateId));
      const fieldIds = new Set(templates.flatMap((t) => t.fields.map((f) => f.id)));
      if (ids.some((id) => !fieldIds.has(id))) {
        throw new WorkflowError(
          "Um campo da chave do caso sairia da primeira etapa. Ajuste a chave antes.",
          "INVALID",
        );
      }
    }
  }

  await db.$transaction([
    db.workflowStageForm.deleteMany({ where: { stageId: stage.id, organizationId } }),
    ...input.forms.map((f, index) =>
      db.workflowStageForm.create({
        data: {
          organizationId,
          stageId: stage.id,
          templateId: f.templateId,
          required: f.required,
          order: index,
        },
      }),
    ),
  ]);
}

// ── Casos ────────────────────────────────────────────────────────────

/**
 * Data da última entrada do caso na etapa. Conta transições que de fato
 * entraram na etapa (não a conclusão, que fica registrada com origem e
 * destino iguais e sem reabertura). Se nunca houve transição para ela, a
 * entrada é a criação do caso.
 */
function enteredAtFor(
  transitions: { toStageId: string; fromStageId: string | null; reopened: boolean; createdAt: Date }[],
  stageId: string,
  caseCreatedAt: Date,
): Date {
  const entries = transitions
    .filter((t) => t.toStageId === stageId && !(t.fromStageId === t.toStageId && !t.reopened))
    .map((t) => t.createdAt);
  if (entries.length === 0) return caseCreatedAt;
  return new Date(Math.max(...entries.map((d) => d.getTime())));
}

/** Formulários obrigatórios de uma etapa que ainda não foram preenchidos desde a última entrada. */
/** Fases de workflow: o id é o do pipeline de tipo WORKFLOW (não tarefas nem ideias). */
const WORKFLOW_PHASE = { pipeline: { kind: "WORKFLOW" } } as const;

type StageWithForms = {
  id: string;
  forms: { templateId: string; required: boolean; template: { title: string } }[];
};

/** templateIds dos obrigatórios da etapa ainda pendentes desde a última entrada. */
async function missingRequirementIds(
  organizationId: string,
  taskId: string,
  stage: StageWithForms,
  enteredAt: Date,
): Promise<string[]> {
  const submissions = await listCaseSubmissions(organizationId, taskId);
  const since = submissions
    .filter((s) => s.stageId === stage.id && s.createdAt >= enteredAt)
    .map((s) => ({ templateId: s.templateId }));
  return missingRequiredTemplates(
    stage.forms.filter((f) => f.required).map((f) => f.templateId),
    since,
  );
}

function titlesFor(ids: string[], stage: StageWithForms): string[] {
  return ids.map((id) => stage.forms.find((f) => f.templateId === id)?.template.title ?? id);
}

async function missingRequirements(
  organizationId: string,
  taskId: string,
  stage: StageWithForms,
  enteredAt: Date,
): Promise<string[]> {
  return titlesFor(await missingRequirementIds(organizationId, taskId, stage, enteredAt), stage);
}

async function loadCaseContext(organizationId: string, taskId: string) {
  const row = await db.task.findFirst({
    where: { id: taskId, organizationId },
    include: {
      workflow: true,
      transitions: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!row) notFound("Caso");
  const stages = await db.pipelinePhase.findMany({
    where: { pipelineId: row.workflowId, organizationId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      order: true,
      semantic: true,
      forms: {
        orderBy: { order: "asc" },
        select: { templateId: true, required: true, template: { select: { title: true } } },
      },
    },
  });
  return { row, stages };
}

export async function startCase(organizationId: string, viewer: Viewer, input: StartCaseInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.workflowId }, "form:submit");
  const workflow = await loadVisibleWorkflow(organizationId, viewer, input.workflowId);
  if (!workflow.isActive) throw new WorkflowError("Este workflow está desativado.", "INVALID");

  const first = await db.pipelinePhase.findFirst({
    where: { pipelineId: workflow.id, organizationId },
    orderBy: { order: "asc" },
    select: { id: true, semantic: true, forms: { select: { templateId: true } } },
  });
  if (!first) throw new WorkflowError("Este workflow ainda não tem etapas.", "INVALID");
  if (!first.forms.some((f) => f.templateId === input.templateId)) {
    throw new WorkflowError("Este formulário não é da primeira etapa.", "FORM_NOT_IN_STAGE");
  }
  await assertTemplateVisible(organizationId, viewer, input.templateId);

  const identifierIds = (workflow.identifierFieldIds as string[] | null) ?? [];
  const key =
    identifierIds.length > 0
      ? buildCaseKey(identifierIds.map((id) => input.answers[id]))
      : null;
  if (identifierIds.length > 0 && key === null) {
    throw new WorkflowError("Preencha os campos que identificam o caso.", "INVALID");
  }

  try {
    return await db.$transaction(async (tx) => {
      if (workflow.identifierUnique && key) {
        // Serializa aberturas com a mesma chave neste workflow.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${workflow.id + "|" + key}))`;
        const clash = await tx.task.findFirst({
          where: { workflowId: workflow.id, organizationId, identifier: key, completedAt: null },
          select: { id: true },
        });
        if (clash) {
          throw new WorkflowError("Já existe um caso aberto com esta identificação.", "DUPLICATE_KEY");
        }
      }

      const caseRow = await tx.task.create({
        data: {
          organizationId,
          workflowId: workflow.id,
          phaseId: first.id,
          title: key ?? "Caso sem identificação",
          status: statusForPhase(first.semantic),
          identifier: key,
          createdById: viewer.userId,
        },
      });
      const submission = await createSubmissionInTx(
        tx,
        organizationId,
        viewer.userId,
        { templateId: input.templateId, answers: input.answers, clientSubmittedAt: input.clientSubmittedAt },
        { taskId: caseRow.id, stageId: first.id },
      );
      // Entrada na primeira etapa + envio: uma rodada só (no máximo uma movimentação automática).
      const automations = [
        ...(await collectFieldAutomations(tx, organizationId, workflow.id, first.id, submission)),
        ...(await collectStageAutomations(tx, organizationId, workflow.id, first.id)),
      ];
      await runRound(tx, organizationId, automations, caseRow.id, `envio:${submission.id}`);
      return caseRow;
    });
  } catch (err) {
    if (err instanceof FormError) throw new WorkflowError(err.message, "INVALID");
    throw err;
  }
}

export async function submitCaseForm(organizationId: string, viewer: Viewer, input: SubmitCaseFormInput) {
  await guardTarget(organizationId, viewer, { taskId: input.taskId }, "form:submit");
  const { row } = await loadCaseContext(organizationId, input.taskId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);
  if (row.completedAt) {
    throw new WorkflowError("Este caso já foi concluído. Reabra-o para preencher formulários.", "CASE_COMPLETED");
  }

  const stageForms = await db.workflowStageForm.findMany({
    where: { stageId: row.phaseId, organizationId },
    select: { templateId: true },
  });
  if (!stageForms.some((f) => f.templateId === input.templateId)) {
    throw new WorkflowError("Este formulário não faz parte da etapa atual do caso.", "FORM_NOT_IN_STAGE");
  }
  await assertTemplateVisible(organizationId, viewer, input.templateId);

  try {
    return await db.$transaction(async (tx) => {
      // Revalida a etapa dentro da transação: o caso pode ter avançado enquanto o formulário era preenchido.
      const current = await tx.task.findFirst({
        where: { id: row.id, organizationId },
        select: { phaseId: true, completedAt: true },
      });
      if (!current || current.completedAt) {
        throw new WorkflowError("O caso mudou enquanto você preenchia. Atualize a tela.", "CONFLICT");
      }
      if (current.phaseId !== row.phaseId) {
        throw new WorkflowError("O caso mudou de etapa enquanto você preenchia. Atualize a tela.", "CONFLICT");
      }
      const submission = await createSubmissionInTx(
        tx,
        organizationId,
        viewer.userId,
        { templateId: input.templateId, answers: input.answers, clientSubmittedAt: input.clientSubmittedAt },
        { taskId: row.id, stageId: row.phaseId },
      );
      const automations = await collectFieldAutomations(
        tx,
        organizationId,
        row.workflowId,
        row.phaseId,
        submission,
      );
      await runRound(tx, organizationId, automations, row.id, `envio:${submission.id}`);
      return submission;
    });
  } catch (err) {
    if (err instanceof FormError) throw new WorkflowError(err.message, "INVALID");
    throw err;
  }
}

/**
 * Move um caso para outra etapa, aplicando as flags do workflow, o
 * bloqueio de formulários obrigatórios e a permissão de cada tipo de
 * movimentação.
 */
export async function moveCase(organizationId: string, viewer: Viewer, taskId: string, targetStageId: string) {
  const { row, stages } = await loadCaseContext(organizationId, taskId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);

  const rules: MoveRules = {
    allowBackward: row.workflow.allowBackward,
    allowSkipStages: row.workflow.allowSkipStages,
    allowReopen: row.workflow.allowReopen,
  };
  const plan = planMove({
    stageIds: stages.map((s) => s.id),
    phaseId: row.phaseId,
    targetStageId,
    completed: row.completedAt !== null,
    rules,
  });
  if (!plan.ok) throw new WorkflowError(MOVE_ERROR_MESSAGES[plan.code], plan.code);

  const permission =
    plan.kind === "backward" ? "case:revert" : plan.kind === "reopen" ? "case:reopen" : "case:advance";
  await guardTarget(organizationId, viewer, { taskId }, permission);

  const gate = stages.find((s) => s.id === plan.gateStageId);
  if (!gate) notFound("Etapa");
  const enteredAt = enteredAtFor(row.transitions, gate.id, row.createdAt);
  const missing = await missingRequirements(organizationId, row.id, gate, enteredAt);
  if (missing.length > 0) {
    throw new WorkflowError(
      `Preencha antes de avançar: ${missing.join(", ")}.`,
      "REQUIREMENTS_PENDING",
    );
  }

  return db.$transaction(async (tx) => {
    const target = await tx.pipelinePhase.findUniqueOrThrow({ where: { id: targetStageId }, select: { semantic: true } });
    const updated = await tx.task.update({
      where: { id: row.id },
      data: {
        phaseId: targetStageId,
        status: statusForPhase(target.semantic),
        completedAt: plan.kind === "reopen" ? null : row.completedAt,
      },
    });
    await tx.workflowCaseTransition.create({
      data: {
        organizationId,
        taskId: row.id,
        fromStageId: row.phaseId,
        toStageId: targetStageId,
        skipped: plan.skipped,
        reopened: plan.reopened,
        actorId: viewer.userId,
      },
    });
    const automations = await collectStageAutomations(tx, organizationId, row.workflowId, targetStageId);
    await runRound(tx, organizationId, automations, row.id, `etapa:${targetStageId}`);
    return updated;
  });
}

/**
 * Conclui o caso na última etapa. A conclusão fica no histórico com origem
 * e destino iguais e `reopened = false`.
 */
export async function completeCase(organizationId: string, viewer: Viewer, taskId: string) {
  await guardTarget(organizationId, viewer, { taskId }, "case:advance");
  const { row, stages } = await loadCaseContext(organizationId, taskId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);
  if (row.completedAt) throw new WorkflowError("Este caso já foi concluído.", "CASE_COMPLETED");
  const last = stages[stages.length - 1];
  if (!last || last.id !== row.phaseId) {
    throw new WorkflowError("Só é possível concluir o caso na última etapa.", "NOT_LAST_STAGE");
  }
  const enteredAt = enteredAtFor(row.transitions, last.id, row.createdAt);
  const missing = await missingRequirements(organizationId, row.id, last, enteredAt);
  if (missing.length > 0) {
    throw new WorkflowError(`Preencha antes de concluir: ${missing.join(", ")}.`, "REQUIREMENTS_PENDING");
  }
  const now = new Date();
  return db.$transaction(async (tx) => {
    const updated = await tx.task.update({
      where: { id: row.id },
      data: { completedAt: now, status: "done" },
    });
    await tx.workflowCaseTransition.create({
      data: {
        organizationId,
        taskId: row.id,
        fromStageId: last.id,
        toStageId: last.id,
        actorId: viewer.userId,
      },
    });
    return updated;
  });
}

/**
 * Visão completa do caso para a tela: progresso por etapa, envios,
 * histórico e as movimentações possíveis para o usuário atual.
 */
export async function describeCase(organizationId: string, viewer: Viewer, taskId: string) {
  const { row, stages } = await loadCaseContext(organizationId, taskId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);

  const submissions = await listCaseSubmissions(organizationId, taskId);
  const currentIndex = stages.findIndex((s) => s.id === row.phaseId);

  const stageViews = await Promise.all(
    stages.map(async (stage, index) => {
      const enteredAt = enteredAtFor(row.transitions, stage.id, row.createdAt);
      const visited = index <= currentIndex || row.transitions.some((t) => t.toStageId === stage.id);
      const missingIds = visited
        ? await missingRequirementIds(organizationId, row.id, stage, enteredAt)
        : [];
      return {
        id: stage.id,
        name: stage.name,
        order: stage.order,
        status: stage.id === row.phaseId ? ("current" as const) : visited ? ("visited" as const) : ("pending" as const),
        forms: stage.forms.map((f) => ({
          templateId: f.templateId,
          title: f.template.title,
          required: f.required,
          done: f.required ? !missingIds.includes(f.templateId) : null,
        })),
        missing: titlesFor(missingIds, stage),
      };
    }),
  );

  const current = stageViews.find((s) => s.id === row.phaseId);
  const canGoNext = !row.completedAt && current?.missing.length === 0;
  const isLast = currentIndex === stages.length - 1;
  const moves = [];
  for (const target of stages) {
    if (target.id === row.phaseId) continue;
    const plan = planMove({
      stageIds: stages.map((s) => s.id),
      phaseId: row.phaseId,
      targetStageId: target.id,
      completed: row.completedAt !== null,
      rules: {
        allowBackward: row.workflow.allowBackward,
        allowSkipStages: row.workflow.allowSkipStages,
        allowReopen: row.workflow.allowReopen,
      },
    });
    if (!plan.ok) continue;
    const permission =
      plan.kind === "backward" ? "case:revert" : plan.kind === "reopen" ? "case:reopen" : "case:advance";
    if (!can(viewer.role, permission)) continue;
    const gate = stages.find((s) => s.id === plan.gateStageId)!;
    const missing = await missingRequirements(
      organizationId,
      row.id,
      gate,
      enteredAtFor(row.transitions, gate.id, row.createdAt),
    );
    moves.push({ targetStageId: target.id, targetName: target.name, kind: plan.kind, blockedBy: missing });
  }

  const completeOptions = {
    available:
      !row.completedAt &&
      isLast &&
      can(viewer.role, "case:advance") &&
      (current?.missing.length ?? 1) === 0,
    blockedBy: !row.completedAt && isLast ? (current?.missing ?? []) : [],
  };

  const runs = await db.workflowAutomationRun.findMany({
    where: { taskId: row.id, organizationId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      result: true,
      detail: true,
      triggeredBy: true,
      createdAt: true,
      automation: { select: { name: true } },
    },
  });

  return {
    task: {
      flagColor: row.flagColor as FlagColor | null,
      id: row.id,
      identifier: row.identifier,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      phaseId: row.phaseId,
    },
    workflow: {
      id: row.workflow.id,
      name: row.workflow.name,
      allowBackward: row.workflow.allowBackward,
      allowSkipStages: row.workflow.allowSkipStages,
      allowReopen: row.workflow.allowReopen,
    },
    stages: stageViews,
    canGoNext,
    moves,
    complete: completeOptions,
    submissions,
    transitions: row.transitions,
    runs,
  };
}

// ── Automações (fase b) ──────────────────────────────────────────────

type StageTriggerConfig = { stageId: string };
type IdleTriggerConfig = { stageId: string; days: number };
type ActionConfigStored =
  | { actionType: "MOVE_CASE"; targetStageId: string }
  | { actionType: "NOTIFY"; groupId: string }
  | { actionType: "FLAG"; color: FlagColor };
type ActionOutcome = { result: "ok" | "blocked" | "skipped" | "error"; detail?: string };

const AUTOMATION_MOVE_MESSAGES: Record<MoveErrorCode, string> = {
  UNKNOWN_STAGE: "Etapa de destino não pertence mais a este workflow.",
  SAME_STAGE: "O caso já está nesta etapa.",
  BACKWARD_NOT_ALLOWED: "Automação não pode voltar casos para etapas anteriores.",
  SKIP_NOT_ALLOWED: "Este workflow não permite pular etapas.",
  REOPEN_NOT_ALLOWED: "Automação não pode reabrir casos concluídos.",
};

function optionsOf(options: unknown): string[] {
  return Array.isArray(options) ? options.filter((o): o is string => typeof o === "string") : [];
}

/** Confere que as referências de gatilho e ação pertencem ao workflow e à organização. */
async function assertCondition(organizationId: string, templateId: string, c: StoredCondition) {
  const field = await db.formField.findFirst({
    where: { id: c.fieldId, templateId: templateId, organizationId },
    select: { type: true, options: true },
  });
  if (!field) throw new WorkflowError("O campo não pertence a este formulário.", "INVALID");
  const ops = OPS_BY_FIELD_TYPE[field.type];
  if (!ops) throw new WorkflowError("Este tipo de campo não pode disparar automações.", "INVALID");
  if (!ops.includes(c.op)) throw new WorkflowError("Esta comparação não se aplica ao campo.", "INVALID");

  const hasValue = c.value !== undefined;
  const hasOther = c.otherFieldId !== undefined;
  if (isCompareOp(c.op)) {
    if (hasValue === hasOther) {
      throw new WorkflowError("Informe um valor ou outro campo para comparar.", "INVALID");
    }
  } else if (hasValue || hasOther) {
    throw new WorkflowError("Verificação de presença não recebe valor nem outro campo.", "INVALID");
  }

  if (hasOther) {
    if (c.otherFieldId === c.fieldId) {
      throw new WorkflowError("Compare o campo com outro campo, não com ele mesmo.", "INVALID");
    }
    const other = await db.formField.findFirst({
      where: { id: c.otherFieldId, templateId: templateId, organizationId },
      select: { type: true },
    });
    if (!other) throw new WorkflowError("O campo de comparação não pertence a este formulário.", "INVALID");
    if (other.type !== field.type) {
      throw new WorkflowError("Os dois campos precisam ser do mesmo tipo.", "INVALID");
    }
  }

  if (hasValue) {
    const value = c.value;
    const bad = (msg: string) => new WorkflowError(msg, "INVALID");
    if (field.type === "YES_NO" && typeof value !== "boolean") throw bad("Para Sim/Não, escolha Sim ou Não.");
    if (field.type === "NUMBER" && typeof value !== "number") throw bad("Para campos numéricos, informe um número.");
    if (field.type === "DATE" && (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))) {
      throw bad("Informe uma data válida.");
    }
    if (field.type === "TEXT" && typeof value !== "string") throw bad("Informe um texto.");
    if (field.type === "SINGLE_CHOICE" || field.type === "MULTI_CHOICE") {
      if (typeof value !== "string" || !optionsOf(field.options).includes(value)) {
        throw bad("Escolha uma das opções do campo.");
      }
    }
  }
}

async function assertAutomationRefs(
  organizationId: string,
  workflowId: string,
  trigger: CreateAutomationInput["trigger"],
  action: CreateAutomationInput["action"],
) {
  const stages = await db.pipelinePhase.findMany({
    where: { pipelineId: workflowId, organizationId },
    select: { id: true, order: true, forms: { select: { templateId: true } } },
  });
  const byId = new Map(stages.map((s) => [s.id, s]));
  const triggerStage = byId.get(trigger.stageId);
  if (!triggerStage) throw new WorkflowError("A etapa do gatilho não pertence a este workflow.", "INVALID");

  if (trigger.triggerType === "FIELD_VALUE") {
    const cfg = fieldTriggerOf(trigger);
    if (!triggerStage.forms.some((f) => f.templateId === cfg.templateId)) {
      throw new WorkflowError("Este formulário não está na etapa do gatilho.", "INVALID");
    }
    if (cfg.conditions.length === 0 || cfg.conditions.length > MAX_CONDITIONS) {
      throw new WorkflowError(`Use de 1 a ${MAX_CONDITIONS} condições.`, "INVALID");
    }
    for (const condition of cfg.conditions) {
      await assertCondition(organizationId, cfg.templateId, condition);
    }
  }

  if (action.actionType === "MOVE_CASE") {
    const target = byId.get(action.targetStageId);
    if (!target) throw new WorkflowError("A etapa de destino não pertence a este workflow.", "INVALID");
    if (target.order <= triggerStage.order) {
      throw new WorkflowError("A automação só pode avançar o caso para uma etapa posterior.", "INVALID");
    }
  }

  if (action.actionType === "NOTIFY") {
    const group = await db.group.findFirst({ where: { id: action.groupId, organizationId }, select: { id: true } });
    if (!group) throw new WorkflowError("Grupo não encontrado.", "INVALID");
  }
}

async function loadManagedWorkflow(organizationId: string, workflowId: string) {
  const workflow = await db.workflow.findFirst({ where: { id: workflowId, organizationId }, select: { id: true } });
  if (!workflow) notFound("Workflow");
  return workflow;
}

/** Forma gravada do gatilho: gatilhos de campo sempre guardam a lista de condições. */
function storedTrigger(trigger: CreateAutomationInput["trigger"]): { triggerType: string; config: Record<string, unknown> } {
  if (trigger.triggerType === "FIELD_VALUE") {
    const cfg = fieldTriggerOf(trigger);
    return {
      triggerType: "FIELD_VALUE",
      config: { stageId: cfg.stageId, templateId: cfg.templateId, combinator: cfg.combinator, conditions: cfg.conditions },
    };
  }
  const { triggerType, ...config } = trigger;
  return { triggerType, config };
}

export async function createAutomation(organizationId: string, viewer: Viewer, input: CreateAutomationInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.workflowId }, "workflow:manage");
  await loadManagedWorkflow(organizationId, input.workflowId);
  await assertAutomationRefs(organizationId, input.workflowId, input.trigger, input.action);

  const { triggerType, config: triggerConfig } = storedTrigger(input.trigger);
  const { actionType, ...actionConfig } = input.action;
  // Ordem nova = depois da última regra da mesma etapa de origem (ordem é por etapa).
  const siblings = await db.workflowAutomation.findMany({
    where: { workflowId: input.workflowId, organizationId },
    select: { order: true, triggerConfig: true },
  });
  const sameStage = siblings.filter((a) => originStageIdOf(a.triggerConfig) === input.trigger.stageId);
  const order = sameStage.reduce((max, a) => Math.max(max, a.order), -1) + 1;
  return db.workflowAutomation.create({
    data: {
      organizationId,
      workflowId: input.workflowId,
      name: input.name,
      enabled: input.enabled,
      order,
      triggerType,
      triggerConfig: triggerConfig as Prisma.InputJsonValue,
      actionType,
      actionConfig: actionConfig as Prisma.InputJsonValue,
    },
  });
}

export async function updateAutomation(organizationId: string, viewer: Viewer, input: UpdateAutomationInput) {
  await guardTarget(organizationId, viewer, { automationId: input.id }, "workflow:manage");
  const current = await db.workflowAutomation.findFirst({ where: { id: input.id, organizationId } });
  if (!current) notFound("Automação");

  const trigger =
    input.trigger ??
    ({ triggerType: current.triggerType, ...(current.triggerConfig as object) } as CreateAutomationInput["trigger"]);
  const action =
    input.action ??
    ({ actionType: current.actionType, ...(current.actionConfig as object) } as CreateAutomationInput["action"]);
  if (input.trigger || input.action) {
    await assertAutomationRefs(organizationId, current.workflowId, trigger, action);
  }

  const { triggerType, config: triggerConfig } = storedTrigger(trigger);
  const { actionType, ...actionConfig } = action;
  return db.workflowAutomation.update({
    where: { id: current.id },
    data: {
      name: input.name ?? undefined,
      enabled: input.enabled ?? undefined,
      triggerType,
      triggerConfig: triggerConfig as Prisma.InputJsonValue,
      actionType,
      actionConfig: actionConfig as Prisma.InputJsonValue,
    },
  });
}

export async function deleteAutomation(organizationId: string, viewer: Viewer, automationId: string) {
  await guardTarget(organizationId, viewer, { automationId }, "workflow:manage");
  const current = await db.workflowAutomation.findFirst({ where: { id: automationId, organizationId }, select: { id: true } });
  if (!current) notFound("Automação");
  await db.workflowAutomation.delete({ where: { id: current.id } });
}

/** Automações de gatilho "envio de formulário" que casam com o envio. */
async function collectFieldAutomations(
  tx: Prisma.TransactionClient,
  organizationId: string,
  workflowId: string,
  stageId: string,
  submission: { id: string; templateId: string; answers: unknown },
): Promise<WorkflowAutomation[]> {
  const answers = (submission.answers ?? {}) as Record<string, unknown>;
  const candidates = await tx.workflowAutomation.findMany({
    where: { workflowId, organizationId, enabled: true, triggerType: "FIELD_VALUE" },
    orderBy: { order: "asc" },
  });
  return candidates.filter((a) => {
    const t = fieldTriggerOf(a.triggerConfig);
    if (t.stageId !== stageId || t.templateId !== submission.templateId) return false;
    return conditionsMatch(t.conditions, t.combinator, answers);
  });
}

/** Automações de gatilho "entrou na etapa". */
async function collectStageAutomations(
  tx: Prisma.TransactionClient,
  organizationId: string,
  workflowId: string,
  stageId: string,
): Promise<WorkflowAutomation[]> {
  const candidates = await tx.workflowAutomation.findMany({
    where: { workflowId, organizationId, enabled: true, triggerType: "STAGE_ENTERED" },
    orderBy: { order: "asc" },
  });
  return candidates.filter((a) => (a.triggerConfig as StageTriggerConfig).stageId === stageId);
}

/**
 * Uma rodada = um evento (envio, entrada em etapa ou caso parado).
 * Dentro da rodada, só uma movimentação automática é aceita; as demais
 * registram "skipped". Movimentos automáticos não disparam novos gatilhos
 * de entrada em etapa (sem encadeamento).
 */
async function runRound(
  tx: Prisma.TransactionClient,
  organizationId: string,
  automations: WorkflowAutomation[],
  taskId: string,
  triggeredBy: string,
) {
  const round = { movedInRound: false };
  for (const automation of automations) {
    await executeAutomation(tx, organizationId, automation, taskId, triggeredBy, round);
  }
}

async function executeAutomation(
  tx: Prisma.TransactionClient,
  organizationId: string,
  automation: WorkflowAutomation,
  taskId: string,
  triggeredBy: string,
  round: { movedInRound: boolean },
) {
  const outcome = await runAction(tx, organizationId, automation, taskId, round);
  await tx.workflowAutomationRun.create({
    data: {
      organizationId,
      automationId: automation.id,
      taskId,
      triggeredBy,
      result: outcome.result,
      detail: outcome.detail ?? null,
    },
  });
}

async function runAction(
  tx: Prisma.TransactionClient,
  organizationId: string,
  automation: WorkflowAutomation,
  taskId: string,
  round: { movedInRound: boolean },
): Promise<ActionOutcome> {
  const action = { actionType: automation.actionType, ...(automation.actionConfig as object) } as ActionConfigStored;
  // Lê de novo a cada ação: uma automação anterior da rodada pode ter mudado o caso.
  const row = await tx.task.findFirst({
    where: { id: taskId, organizationId },
    include: { workflow: true, transitions: { orderBy: { createdAt: "asc" } } },
  });
  if (!row) return { result: "error", detail: "Caso não encontrado." };

  if (action.actionType === "FLAG") {
    await tx.task.update({ where: { id: taskId }, data: { flagColor: action.color } });
    return { result: "ok", detail: `Alerta ${action.color}` };
  }

  if (action.actionType === "NOTIFY") {
    const group = await tx.group.findFirst({ where: { id: action.groupId, organizationId }, select: { id: true, name: true } });
    if (!group) return { result: "error", detail: "O grupo não existe mais." };
    const stage = await tx.pipelinePhase.findFirst({ where: { id: row.phaseId }, select: { name: true } });
    await tx.workflowNotification.create({
      data: {
        organizationId,
        workflowId: row.workflowId,
        taskId,
        groupId: group.id,
        message: `${automation.name}: ${row.identifier ?? "caso sem identificação"} em ${stage?.name ?? "etapa"}`,
      },
    });
    return { result: "ok", detail: `Aviso para ${group.name}` };
  }

  // MOVE_CASE
  const decision = await decideMove(tx, organizationId, row, action.targetStageId, round.movedInRound);
  if (decision.kind === "stop") return { result: decision.result, detail: decision.detail };

  await tx.task.update({
    where: { id: taskId },
    data: { phaseId: decision.target.id, status: statusForPhase(decision.target.semantic) },
  });
  await tx.workflowCaseTransition.create({
    data: {
      organizationId,
      taskId,
      fromStageId: row.phaseId,
      toStageId: decision.target.id,
      skipped: decision.skipped,
      reopened: false,
      actorId: null,
      automationId: automation.id,
    },
  });
  round.movedInRound = true;
  return { result: "ok", detail: `Movido para ${decision.target.name}` };
}

type MoveCaseRow = {
  id: string;
  workflowId: string;
  phaseId: string;
  completedAt: Date | null;
  createdAt: Date;
  workflow: { allowSkipStages: boolean };
  transitions: { toStageId: string; fromStageId: string | null; reopened: boolean; createdAt: Date }[];
};

type MoveDecision =
  | { kind: "move"; target: { id: string; name: string; semantic: string }; skipped: boolean }
  | { kind: "stop"; result: "blocked" | "skipped" | "error"; detail: string };

/**
 * Decide se uma automação de movimentação pode mover o caso agora. Só lê.
 * Quem grava é `runAction`; a simulação usa esta mesma função, então o resultado é o mesmo.
 */
async function decideMove(
  db: Prisma.TransactionClient,
  organizationId: string,
  row: MoveCaseRow,
  targetStageId: string,
  movedInRound: boolean,
): Promise<MoveDecision> {
  if (row.completedAt) return { kind: "stop", result: "blocked", detail: "O caso já está concluído." };
  if (movedInRound) {
    return { kind: "stop", result: "skipped", detail: "Outra automação já moveu este caso nesta rodada." };
  }
  if (targetStageId === row.phaseId) {
    return { kind: "stop", result: "skipped", detail: "O caso já está nesta etapa." };
  }

  const stages = await db.pipelinePhase.findMany({
    where: { pipelineId: row.workflowId, organizationId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      semantic: true,
      forms: {
        orderBy: { order: "asc" },
        select: { templateId: true, required: true, template: { select: { title: true } } },
      },
    },
  });
  const target = stages.find((s) => s.id === targetStageId);
  if (!target) return { kind: "stop", result: "error", detail: "A etapa de destino não existe mais." };

  const plan = planMove({
    stageIds: stages.map((s) => s.id),
    phaseId: row.phaseId,
    targetStageId,
    completed: false,
    // Automação nunca volta nem reabre: essas movimentações exigem o usuário.
    rules: { allowBackward: false, allowSkipStages: row.workflow.allowSkipStages, allowReopen: false },
  });
  if (!plan.ok) return { kind: "stop", result: "blocked", detail: AUTOMATION_MOVE_MESSAGES[plan.code] };

  const gate = stages.find((s) => s.id === plan.gateStageId);
  if (!gate) return { kind: "stop", result: "error", detail: "Etapa atual não encontrada." };
  const enteredAt = enteredAtFor(row.transitions, gate.id, row.createdAt);
  // Lê dentro da transação: o envio que disparou a automação ainda não está commitado.
  const submissions = await db.formSubmission.findMany({
    where: { organizationId, taskId: row.id, stageId: gate.id, createdAt: { gte: enteredAt } },
    select: { templateId: true },
  });
  const required = gate.forms.filter((f) => f.required);
  const missingIds = missingRequiredTemplates(
    required.map((f) => f.templateId),
    submissions,
  );
  if (missingIds.length > 0) {
    const titles = missingIds.map((id) => required.find((f) => f.templateId === id)?.template.title ?? id);
    return { kind: "stop", result: "blocked", detail: `Faltam formulários obrigatórios: ${titles.join(", ")}.` };
  }

  return { kind: "move", target: { id: target.id, name: target.name, semantic: target.semantic }, skipped: plan.skipped };
}

export type ReorderAutomationsInput = { workflowId: string; stageId: string; orderedIds: string[] };

/**
 * Nova ordem das regras de uma etapa de origem. A ordem só vale entre regras da mesma
 * etapa, porque só elas avaliam no mesmo envio. Só o gestor reordena.
 */
export async function reorderAutomations(organizationId: string, viewer: Viewer, input: ReorderAutomationsInput) {
  await guardTarget(organizationId, viewer, { workflowId: input.workflowId }, "workflow:manage");
  await loadManagedWorkflow(organizationId, input.workflowId);
  const stage = await db.pipelinePhase.findFirst({
    where: { id: input.stageId, pipelineId: input.workflowId, organizationId, ...WORKFLOW_PHASE },
    select: { id: true },
  });
  if (!stage) notFound("Etapa");
  const automations = await db.workflowAutomation.findMany({
    where: { workflowId: input.workflowId, organizationId },
    select: { id: true, triggerConfig: true },
  });
  const currentIds = automations
    .filter((a) => originStageIdOf(a.triggerConfig) === input.stageId)
    .map((a) => a.id);
  if (!isPermutationOf(currentIds, input.orderedIds)) {
    throw new WorkflowError("A nova ordem precisa conter exatamente as regras desta etapa.", "INVALID");
  }
  await db.$transaction(
    input.orderedIds.map((id, index) => db.workflowAutomation.update({ where: { id }, data: { order: index } })),
  );
  return { count: input.orderedIds.length };
}

export type SimulationOutcome = "ok" | "blocked" | "skipped" | "error" | "none";
export type SimulationResult = {
  enabled: boolean;
  fires: boolean;
  trigger: string;
  outcome: SimulationOutcome;
  detail: string;
  winner: { id: string; name: string } | null;
  /** Gatilhos de campo: cada condição e se bateu com a última resposta. */
  conditions?: { label: string; matched: boolean }[];
};

type Evaluated = { outcome: SimulationOutcome; detail: string; moved: boolean };

const FLAG_LABEL: Record<FlagColor, string> = { red: "vermelho", amber: "âmbar", green: "verde", blue: "azul" };

/** Resultado da ação de uma regra agora, sem gravar. Mesma decisão da execução real. */
async function evaluateNow(
  organizationId: string,
  automation: WorkflowAutomation,
  row: MoveCaseRow,
  movedInRound: boolean,
): Promise<Evaluated> {
  const action = { actionType: automation.actionType, ...(automation.actionConfig as object) } as ActionConfigStored;
  if (action.actionType === "FLAG") {
    return { outcome: "ok", detail: `Marcaria alerta ${FLAG_LABEL[action.color]}.`, moved: false };
  }
  if (action.actionType === "NOTIFY") {
    const group = await db.group.findFirst({
      where: { id: action.groupId, organizationId },
      select: { name: true },
    });
    if (!group) return { outcome: "error", detail: "O grupo não existe mais.", moved: false };
    return { outcome: "ok", detail: `Avisaria o grupo ${group.name}.`, moved: false };
  }
  const decision = await decideMove(db, organizationId, row, action.targetStageId, movedInRound);
  if (decision.kind === "move") {
    return { outcome: "ok", detail: `Moveria o caso para ${decision.target.name}.`, moved: true };
  }
  return { outcome: decision.result, detail: decision.detail, moved: false };
}

/**
 * Percorre as regras que disparam no mesmo evento, na ordem, como a rodada real:
 * a primeira movimentação aceita vence e as seguintes ficam "skipped".
 */
async function simulateRound(
  organizationId: string,
  target: WorkflowAutomation,
  candidates: WorkflowAutomation[],
  row: MoveCaseRow,
): Promise<{ outcome: SimulationOutcome; detail: string; winner: { id: string; name: string } | null }> {
  let winner: WorkflowAutomation | null = null;
  for (const candidate of candidates) {
    // Regra desligada não executa, a não ser que seja a própria simulada.
    if (candidate.id !== target.id && !candidate.enabled) continue;
    const evaluated = await evaluateNow(organizationId, candidate, row, winner !== null);
    if (candidate.id === target.id) {
      const detail =
        evaluated.outcome === "skipped" && winner
          ? `Outra regra (${winner.name}) já moveria o caso nesta rodada.`
          : evaluated.detail;
      return { outcome: evaluated.outcome, detail, winner: winner ? { id: winner.id, name: winner.name } : null };
    }
    if (evaluated.moved) winner = candidate;
  }
  return { outcome: "none", detail: "A regra não entrou na avaliação.", winner: null };
}

/**
 * Simula uma regra sobre um caso, sem gravar nada (nenhuma linha em caso, transição,
 * envio, execução, aviso ou alerta). Usa o estado atual do caso: a última resposta do
 * formulário da etapa, a etapa atual e o tempo parado. Regras desligadas também podem
 * ser simuladas, para testar antes de ligar.
 */
export async function simulateAutomation(
  organizationId: string,
  viewer: Viewer,
  input: { automationId: string; taskId: string },
): Promise<SimulationResult> {
  await guardTarget(organizationId, viewer, { automationId: input.automationId }, "workflow:manage");
  const automation = await db.workflowAutomation.findFirst({
    where: { id: input.automationId, organizationId },
  });
  if (!automation) notFound("Automação");
  const row = await db.task.findFirst({
    where: { id: input.taskId, organizationId, workflowId: automation.workflowId },
    include: { workflow: true, transitions: { orderBy: { createdAt: "asc" } } },
  });
  if (!row) notFound("Caso");

  const base = { enabled: automation.enabled };
  const notHere = "O caso não está na etapa desta regra.";

  if (automation.triggerType === "CASE_IDLE") {
    const config = automation.triggerConfig as IdleTriggerConfig;
    if (row.phaseId !== config.stageId) {
      return { ...base, fires: false, trigger: notHere, outcome: "none", detail: "Nada seria executado.", winner: null };
    }
    const enteredAt = enteredAtFor(row.transitions, config.stageId, row.createdAt);
    if (!isIdleFor(enteredAt, new Date(), config.days)) {
      return {
        ...base,
        fires: false,
        trigger: `O caso ainda não está parado há ${config.days} dia(s).`,
        outcome: "none",
        detail: "Nada seria executado.",
        winner: null,
      };
    }
    const evaluated = await evaluateNow(organizationId, automation, row, false);
    return {
      ...base,
      fires: true,
      trigger: `O caso está parado há ${config.days} dia(s) na etapa.`,
      outcome: evaluated.outcome,
      detail: evaluated.detail,
      winner: null,
    };
  }

  if (automation.triggerType === "STAGE_ENTERED") {
    const config = automation.triggerConfig as StageTriggerConfig;
    if (row.phaseId !== config.stageId) {
      return { ...base, fires: false, trigger: notHere, outcome: "none", detail: "Nada seria executado.", winner: null };
    }
    const candidates = await db.workflowAutomation.findMany({
      where: { workflowId: automation.workflowId, organizationId, triggerType: "STAGE_ENTERED" },
      orderBy: { order: "asc" },
    });
    const sameStage = candidates.filter((a) => (a.triggerConfig as StageTriggerConfig).stageId === config.stageId);
    const round = await simulateRound(organizationId, automation, sameStage, row);
    return {
      ...base,
      fires: true,
      trigger: "Simulação com o estado atual: o caso está nesta etapa.",
      ...round,
    };
  }

  // FIELD_VALUE: avalia a última resposta do formulário desta etapa.
  const config = fieldTriggerOf(automation.triggerConfig);
  if (row.phaseId !== config.stageId) {
    return {
      ...base,
      fires: false,
      trigger: "O caso não está na etapa desta regra. Ela só avalia envios feitos nesta etapa.",
      outcome: "none",
      detail: "Nada seria executado.",
      winner: null,
    };
  }
  const submission = await db.formSubmission.findFirst({
    where: { organizationId, taskId: row.id, stageId: config.stageId, templateId: config.templateId },
    orderBy: { createdAt: "desc" },
    select: { answers: true },
  });
  if (!submission) {
    return {
      ...base,
      fires: false,
      trigger: "Ainda não há envio deste formulário nesta etapa.",
      outcome: "none",
      detail: "Nada seria executado.",
      winner: null,
    };
  }
  const answers = (submission.answers ?? {}) as Record<string, unknown>;
  const labels = await db.formField.findMany({
    where: { templateId: config.templateId, id: { in: config.conditions.map((c) => c.fieldId) } },
    select: { id: true, label: true },
  });
  const labelOf = (fieldId: string) => labels.find((f) => f.id === fieldId)?.label ?? "campo removido";
  const conditions = config.conditions.map((c) => ({ label: labelOf(c.fieldId), matched: conditionMatches(c, answers) }));
  if (!conditionsMatch(config.conditions, config.combinator, answers)) {
    return {
      ...base,
      fires: false,
      trigger: "As respostas do último envio não atendem à condição.",
      outcome: "none",
      detail: "Nada seria executado.",
      winner: null,
      conditions,
    };
  }
  const candidates = await db.workflowAutomation.findMany({
    where: { workflowId: automation.workflowId, organizationId, triggerType: "FIELD_VALUE" },
    orderBy: { order: "asc" },
  });
  const sameEvent = candidates.filter((a) => {
    const t = fieldTriggerOf(a.triggerConfig);
    return t.stageId === config.stageId && t.templateId === config.templateId && conditionsMatch(t.conditions, t.combinator, answers);
  });
  const round = await simulateRound(organizationId, automation, sameEvent, row);
  return {
    ...base,
    fires: true,
    trigger: "As respostas do último envio atendem à condição.",
    ...round,
    conditions,
  };
}

/**
 * Avalia as automações de caso parado. Chamada pelo agendador (cron).
 * Cada automação executa no máximo uma vez por entrada do caso na etapa.
 */
export async function runIdleAutomations(now: Date = new Date()) {
  const automations = await db.workflowAutomation.findMany({
    where: { enabled: true, triggerType: "CASE_IDLE", workflow: { isActive: true } },
    orderBy: [{ organizationId: "asc" }, { order: "asc" }],
  });
  let checked = 0;
  let executed = 0;
  for (const automation of automations) {
    const config = automation.triggerConfig as IdleTriggerConfig;
    const cases = await db.task.findMany({
      where: {
        workflowId: automation.workflowId,
        organizationId: automation.organizationId,
        phaseId: config.stageId,
        completedAt: null,
      },
      select: {
        id: true,
        createdAt: true,
        transitions: {
          orderBy: { createdAt: "asc" },
          select: { fromStageId: true, toStageId: true, reopened: true, createdAt: true },
        },
      },
    });
    for (const c of cases) {
      checked++;
      const enteredAt = enteredAtFor(c.transitions, config.stageId, c.createdAt);
      if (!isIdleFor(enteredAt, now, config.days)) continue;
      const triggeredBy = idleTriggerKey(enteredAt);
      const didRun = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${automation.id + "|" + c.id + "|" + triggeredBy}))`;
        const done = await tx.workflowAutomationRun.findFirst({
          where: { automationId: automation.id, taskId: c.id, triggeredBy },
          select: { id: true },
        });
        if (done) return false;
        await executeAutomation(tx, automation.organizationId, automation, c.id, triggeredBy, { movedInRound: false });
        return true;
      });
      if (didRun) executed++;
    }
  }
  return { checked, executed };
}
