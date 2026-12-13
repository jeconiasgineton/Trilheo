import { Prisma, type WorkflowAutomation } from "@prisma/client";
import { db } from "@/lib/db";
import { assertAreaInOrg, getViewerGroups } from "@/lib/modules/access/service";
import {
  fieldMatches,
  idleTriggerKey,
  isCompareOp,
  isIdleFor,
  OPS_BY_FIELD_TYPE,
  type FieldOp,
  type FieldValue,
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

async function loadVisibleWorkflow(organizationId: string, viewer: Viewer, workflowId: string) {
  const workflow = await db.workflow.findFirst({ where: { id: workflowId, organizationId } });
  if (!workflow) notFound("Workflow");
  const areas = await viewerGroupAreas(organizationId, viewer.userId);
  if (!isWorkflowVisibleTo(workflow, viewer, areas)) notFound("Workflow");
  return workflow;
}

// ── Workflow (configuração) ──────────────────────────────────────────

export async function listWorkflows(organizationId: string, viewer: Viewer) {
  const rows = await db.workflow.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      description: true,
      areaId: true,
      isActive: true,
      _count: { select: { stages: true } },
    },
  });
  const areas = await viewerGroupAreas(organizationId, viewer.userId);
  return rows.filter((w) => isWorkflowVisibleTo(w, viewer, areas));
}

/** Tela de configuração (só gestor). Inclui formulários de cada etapa e campos da primeira. */
export async function getWorkflowConfig(organizationId: string, viewer: Viewer, workflowId: string) {
  requireCan(viewer.role, "workflow:manage");
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    include: {
      stages: {
        orderBy: { order: "asc" },
        include: {
          forms: {
            orderBy: { order: "asc" },
            select: { id: true, templateId: true, required: true, order: true },
          },
        },
      },
    },
  });
  if (!workflow) notFound("Workflow");

  const templateIds = [...new Set(workflow.stages.flatMap((s) => s.forms.map((f) => f.templateId)))];
  const templates = await listTemplateSummaries(organizationId, templateIds);
  const automations = await db.workflowAutomation.findMany({
    where: { workflowId, organizationId },
    orderBy: { order: "asc" },
  });
  return { workflow, templates, automations };
}

/** Quadro do workflow: etapas com casos abertos e contagem de concluídos. */
export async function getBoard(organizationId: string, viewer: Viewer, workflowId: string) {
  const workflow = await loadVisibleWorkflow(organizationId, viewer, workflowId);
  const stages = await db.workflowStage.findMany({
    where: { workflowId, organizationId },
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
      cases: {
        where: { completedAt: null },
        orderBy: { createdAt: "asc" },
        select: { id: true, identifier: true, createdAt: true, updatedAt: true, flagColor: true },
      },
    },
  });
  // Só mostra os formulários que este usuário consegue preencher.
  const visible = await visibleTemplateIds(organizationId, viewer);
  const stagesOut = stages.map((stage) => ({
    ...stage,
    forms: visible ? stage.forms.filter((f) => visible.includes(f.templateId)) : stage.forms,
  }));
  const completed = await db.workflowCase.count({
    where: { workflowId, organizationId, completedAt: { not: null } },
  });
  const manager = can(viewer.role, "workflow:manage");
  const groupIds = manager ? null : (await getViewerGroups(organizationId, viewer.userId)).map((g) => g.id);
  const notifications = await db.workflowNotification.findMany({
    where: { workflowId, organizationId, ...(groupIds ? { groupId: { in: groupIds } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, message: true, createdAt: true, case: { select: { id: true, identifier: true } } },
  });
  return { workflow, stages: stagesOut, completedCount: completed, notifications };
}

export async function createWorkflow(organizationId: string, viewer: Viewer, input: CreateWorkflowInput) {
  requireCan(viewer.role, "workflow:manage");
  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);
  return db.workflow.create({
    data: {
      organizationId,
      name: input.name,
      description: input.description ?? null,
      areaId: input.areaId ?? null,
      identifierUnique: input.identifierUnique,
      allowBackward: input.allowBackward,
      allowSkipStages: input.allowSkipStages,
      allowReopen: input.allowReopen,
    },
  });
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
  return db.workflowStage.findFirst({
    where: { workflowId, organizationId },
    orderBy: { order: "asc" },
    select: { id: true, order: true },
  });
}

export async function updateWorkflow(organizationId: string, viewer: Viewer, input: UpdateWorkflowInput) {
  requireCan(viewer.role, "workflow:manage");
  const existing = await db.workflow.findFirst({ where: { id: input.id, organizationId } });
  if (!existing) notFound("Workflow");

  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);

  if (input.identifierFieldIds !== undefined) {
    const casesCount = await db.workflowCase.count({ where: { workflowId: input.id, organizationId } });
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
  return db.workflow.update({
    where: { id },
    data: { ...rest, ...identifierData },
  });
}

export async function deleteWorkflow(organizationId: string, viewer: Viewer, workflowId: string) {
  requireCan(viewer.role, "workflow:manage");
  const workflow = await db.workflow.findFirst({ where: { id: workflowId, organizationId } });
  if (!workflow) notFound("Workflow");
  const casesCount = await db.workflowCase.count({ where: { workflowId, organizationId } });
  if (casesCount > 0) {
    throw new WorkflowError("Este workflow já tem casos. Desative-o em vez de excluir.", "HAS_CASES");
  }
  await db.workflow.delete({ where: { id: workflowId } });
}

// ── Etapas ───────────────────────────────────────────────────────────

export async function createStage(organizationId: string, viewer: Viewer, input: CreateStageInput) {
  requireCan(viewer.role, "workflow:manage");
  const workflow = await db.workflow.findFirst({ where: { id: input.workflowId, organizationId } });
  if (!workflow) notFound("Workflow");
  const last = await db.workflowStage.findFirst({
    where: { workflowId: input.workflowId, organizationId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  return db.workflowStage.create({
    data: {
      organizationId,
      workflowId: input.workflowId,
      name: input.name,
      color: input.color ?? null,
      order: (last?.order ?? -1) + 1,
    },
  });
}

export async function updateStage(organizationId: string, viewer: Viewer, input: UpdateStageInput) {
  requireCan(viewer.role, "workflow:manage");
  const stage = await db.workflowStage.findFirst({ where: { id: input.id, organizationId } });
  if (!stage) notFound("Etapa");
  const { id, ...data } = input;
  return db.workflowStage.update({ where: { id }, data });
}

export async function reorderStages(organizationId: string, viewer: Viewer, input: ReorderStagesInput) {
  requireCan(viewer.role, "workflow:manage");
  const stages = await db.workflowStage.findMany({
    where: { workflowId: input.workflowId, organizationId },
    select: { id: true },
  });
  const current = new Set(stages.map((s) => s.id));
  const sameSet =
    current.size === input.orderedIds.length &&
    input.orderedIds.every((id) => current.has(id)) &&
    new Set(input.orderedIds).size === input.orderedIds.length;
  if (!sameSet) throw new WorkflowError("A nova ordem precisa listar todas as etapas do workflow.", "INVALID");

  await db.$transaction(
    input.orderedIds.map((id, index) => db.workflowStage.update({ where: { id }, data: { order: index } })),
  );
}

export async function deleteStage(organizationId: string, viewer: Viewer, stageId: string) {
  requireCan(viewer.role, "workflow:manage");
  const stage = await db.workflowStage.findFirst({ where: { id: stageId, organizationId } });
  if (!stage) notFound("Etapa");
  const [casesHere, transitions] = await Promise.all([
    db.workflowCase.count({ where: { currentStageId: stageId, organizationId } }),
    db.workflowCaseTransition.count({
      where: { organizationId, OR: [{ fromStageId: stageId }, { toStageId: stageId }] },
    }),
  ]);
  if (casesHere > 0 || transitions > 0) {
    throw new WorkflowError("Esta etapa já tem casos ou histórico. Não pode ser excluída.", "HAS_CASES");
  }
  const automations = await db.workflowAutomation.findMany({
    where: { workflowId: stage.workflowId, organizationId },
    select: { triggerConfig: true, actionConfig: true },
  });
  const referenced = automations.some(
    (a) =>
      (a.triggerConfig as { stageId?: string }).stageId === stageId ||
      (a.actionConfig as { targetStageId?: string }).targetStageId === stageId,
  );
  if (referenced) {
    throw new WorkflowError("Uma automação usa esta etapa. Remova ou ajuste a automação antes.", "INVALID");
  }
  await db.workflowStage.delete({ where: { id: stageId } });
}

/** Substitui a lista de formulários da etapa (ordem e obrigatoriedade). */
export async function setStageForms(organizationId: string, viewer: Viewer, input: SetStageFormsInput) {
  requireCan(viewer.role, "workflow:manage");
  const stage = await db.workflowStage.findFirst({
    where: { id: input.stageId, organizationId },
    select: { id: true, workflowId: true },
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
  const first = await firstStage(stage.workflowId, organizationId);
  if (first?.id === stage.id) {
    const workflow = await db.workflow.findUnique({ where: { id: stage.workflowId } });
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
type StageWithForms = {
  id: string;
  forms: { templateId: string; required: boolean; template: { title: string } }[];
};

/** templateIds dos obrigatórios da etapa ainda pendentes desde a última entrada. */
async function missingRequirementIds(
  organizationId: string,
  caseId: string,
  stage: StageWithForms,
  enteredAt: Date,
): Promise<string[]> {
  const submissions = await listCaseSubmissions(organizationId, caseId);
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
  caseId: string,
  stage: StageWithForms,
  enteredAt: Date,
): Promise<string[]> {
  return titlesFor(await missingRequirementIds(organizationId, caseId, stage, enteredAt), stage);
}

async function loadCaseContext(organizationId: string, caseId: string) {
  const row = await db.workflowCase.findFirst({
    where: { id: caseId, organizationId },
    include: {
      workflow: true,
      transitions: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!row) notFound("Caso");
  const stages = await db.workflowStage.findMany({
    where: { workflowId: row.workflowId, organizationId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      order: true,
      forms: {
        orderBy: { order: "asc" },
        select: { templateId: true, required: true, template: { select: { title: true } } },
      },
    },
  });
  return { row, stages };
}

export async function startCase(organizationId: string, viewer: Viewer, input: StartCaseInput) {
  requireCan(viewer.role, "form:submit");
  const workflow = await loadVisibleWorkflow(organizationId, viewer, input.workflowId);
  if (!workflow.isActive) throw new WorkflowError("Este workflow está desativado.", "INVALID");

  const first = await db.workflowStage.findFirst({
    where: { workflowId: workflow.id, organizationId },
    orderBy: { order: "asc" },
    select: { id: true, forms: { select: { templateId: true } } },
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
        const clash = await tx.workflowCase.findFirst({
          where: { workflowId: workflow.id, organizationId, identifier: key, completedAt: null },
          select: { id: true },
        });
        if (clash) {
          throw new WorkflowError("Já existe um caso aberto com esta identificação.", "DUPLICATE_KEY");
        }
      }

      const caseRow = await tx.workflowCase.create({
        data: {
          organizationId,
          workflowId: workflow.id,
          currentStageId: first.id,
          identifier: key,
          createdById: viewer.userId,
        },
      });
      const submission = await createSubmissionInTx(
        tx,
        organizationId,
        viewer.userId,
        { templateId: input.templateId, answers: input.answers, clientSubmittedAt: input.clientSubmittedAt },
        { caseId: caseRow.id, stageId: first.id },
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
  requireCan(viewer.role, "form:submit");
  const { row } = await loadCaseContext(organizationId, input.caseId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);
  if (row.completedAt) {
    throw new WorkflowError("Este caso já foi concluído. Reabra-o para preencher formulários.", "CASE_COMPLETED");
  }

  const stageForms = await db.workflowStageForm.findMany({
    where: { stageId: row.currentStageId, organizationId },
    select: { templateId: true },
  });
  if (!stageForms.some((f) => f.templateId === input.templateId)) {
    throw new WorkflowError("Este formulário não faz parte da etapa atual do caso.", "FORM_NOT_IN_STAGE");
  }
  await assertTemplateVisible(organizationId, viewer, input.templateId);

  try {
    return await db.$transaction(async (tx) => {
      // Revalida a etapa dentro da transação: o caso pode ter avançado enquanto o formulário era preenchido.
      const current = await tx.workflowCase.findFirst({
        where: { id: row.id, organizationId },
        select: { currentStageId: true, completedAt: true },
      });
      if (!current || current.completedAt) {
        throw new WorkflowError("O caso mudou enquanto você preenchia. Atualize a tela.", "CONFLICT");
      }
      if (current.currentStageId !== row.currentStageId) {
        throw new WorkflowError("O caso mudou de etapa enquanto você preenchia. Atualize a tela.", "CONFLICT");
      }
      const submission = await createSubmissionInTx(
        tx,
        organizationId,
        viewer.userId,
        { templateId: input.templateId, answers: input.answers, clientSubmittedAt: input.clientSubmittedAt },
        { caseId: row.id, stageId: row.currentStageId },
      );
      const automations = await collectFieldAutomations(
        tx,
        organizationId,
        row.workflowId,
        row.currentStageId,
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
export async function moveCase(organizationId: string, viewer: Viewer, caseId: string, targetStageId: string) {
  const { row, stages } = await loadCaseContext(organizationId, caseId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);

  const rules: MoveRules = {
    allowBackward: row.workflow.allowBackward,
    allowSkipStages: row.workflow.allowSkipStages,
    allowReopen: row.workflow.allowReopen,
  };
  const plan = planMove({
    stageIds: stages.map((s) => s.id),
    currentStageId: row.currentStageId,
    targetStageId,
    completed: row.completedAt !== null,
    rules,
  });
  if (!plan.ok) throw new WorkflowError(MOVE_ERROR_MESSAGES[plan.code], plan.code);

  const permission =
    plan.kind === "backward" ? "case:revert" : plan.kind === "reopen" ? "case:reopen" : "case:advance";
  requireCan(viewer.role, permission);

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
    const updated = await tx.workflowCase.update({
      where: { id: row.id },
      data: {
        currentStageId: targetStageId,
        completedAt: plan.kind === "reopen" ? null : row.completedAt,
      },
    });
    await tx.workflowCaseTransition.create({
      data: {
        organizationId,
        caseId: row.id,
        fromStageId: row.currentStageId,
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
export async function completeCase(organizationId: string, viewer: Viewer, caseId: string) {
  requireCan(viewer.role, "case:advance");
  const { row, stages } = await loadCaseContext(organizationId, caseId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);
  if (row.completedAt) throw new WorkflowError("Este caso já foi concluído.", "CASE_COMPLETED");
  const last = stages[stages.length - 1];
  if (!last || last.id !== row.currentStageId) {
    throw new WorkflowError("Só é possível concluir o caso na última etapa.", "NOT_LAST_STAGE");
  }
  const enteredAt = enteredAtFor(row.transitions, last.id, row.createdAt);
  const missing = await missingRequirements(organizationId, row.id, last, enteredAt);
  if (missing.length > 0) {
    throw new WorkflowError(`Preencha antes de concluir: ${missing.join(", ")}.`, "REQUIREMENTS_PENDING");
  }
  const now = new Date();
  return db.$transaction(async (tx) => {
    const updated = await tx.workflowCase.update({
      where: { id: row.id },
      data: { completedAt: now },
    });
    await tx.workflowCaseTransition.create({
      data: {
        organizationId,
        caseId: row.id,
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
export async function describeCase(organizationId: string, viewer: Viewer, caseId: string) {
  const { row, stages } = await loadCaseContext(organizationId, caseId);
  await loadVisibleWorkflow(organizationId, viewer, row.workflowId);

  const submissions = await listCaseSubmissions(organizationId, caseId);
  const currentIndex = stages.findIndex((s) => s.id === row.currentStageId);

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
        status: stage.id === row.currentStageId ? ("current" as const) : visited ? ("visited" as const) : ("pending" as const),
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

  const current = stageViews.find((s) => s.id === row.currentStageId);
  const canGoNext = !row.completedAt && current?.missing.length === 0;
  const isLast = currentIndex === stages.length - 1;
  const moves = [];
  for (const target of stages) {
    if (target.id === row.currentStageId) continue;
    const plan = planMove({
      stageIds: stages.map((s) => s.id),
      currentStageId: row.currentStageId,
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
    where: { caseId: row.id, organizationId },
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
    case: {
      flagColor: row.flagColor as FlagColor | null,
      id: row.id,
      identifier: row.identifier,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      currentStageId: row.currentStageId,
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

type FieldTriggerConfig = {
  stageId: string;
  templateId: string;
  fieldId: string;
  op: FieldOp;
  value?: FieldValue;
  otherFieldId?: string;
};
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
async function assertAutomationRefs(
  organizationId: string,
  workflowId: string,
  trigger: CreateAutomationInput["trigger"],
  action: CreateAutomationInput["action"],
) {
  const stages = await db.workflowStage.findMany({
    where: { workflowId, organizationId },
    select: { id: true, order: true, forms: { select: { templateId: true } } },
  });
  const byId = new Map(stages.map((s) => [s.id, s]));
  const triggerStage = byId.get(trigger.stageId);
  if (!triggerStage) throw new WorkflowError("A etapa do gatilho não pertence a este workflow.", "INVALID");

  if (trigger.triggerType === "FIELD_VALUE") {
    if (!triggerStage.forms.some((f) => f.templateId === trigger.templateId)) {
      throw new WorkflowError("Este formulário não está na etapa do gatilho.", "INVALID");
    }
    const field = await db.formField.findFirst({
      where: { id: trigger.fieldId, templateId: trigger.templateId, organizationId },
      select: { type: true, options: true },
    });
    if (!field) throw new WorkflowError("O campo não pertence a este formulário.", "INVALID");
    const ops = OPS_BY_FIELD_TYPE[field.type];
    if (!ops) throw new WorkflowError("Este tipo de campo não pode disparar automações.", "INVALID");
    if (!ops.includes(trigger.op)) throw new WorkflowError("Esta comparação não se aplica ao campo.", "INVALID");

    const hasValue = trigger.value !== undefined;
    const hasOther = trigger.otherFieldId !== undefined;
    if (isCompareOp(trigger.op)) {
      if (hasValue === hasOther) {
        throw new WorkflowError("Informe um valor ou outro campo para comparar.", "INVALID");
      }
    } else if (hasValue || hasOther) {
      throw new WorkflowError("Verificação de presença não recebe valor nem outro campo.", "INVALID");
    }

    if (hasOther) {
      if (trigger.otherFieldId === trigger.fieldId) {
        throw new WorkflowError("Compare o campo com outro campo, não com ele mesmo.", "INVALID");
      }
      const other = await db.formField.findFirst({
        where: { id: trigger.otherFieldId, templateId: trigger.templateId, organizationId },
        select: { type: true },
      });
      if (!other) throw new WorkflowError("O campo de comparação não pertence a este formulário.", "INVALID");
      if (other.type !== field.type) {
        throw new WorkflowError("Os dois campos precisam ser do mesmo tipo.", "INVALID");
      }
    }

    if (hasValue) {
      const value = trigger.value;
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

export async function createAutomation(organizationId: string, viewer: Viewer, input: CreateAutomationInput) {
  requireCan(viewer.role, "workflow:manage");
  await loadManagedWorkflow(organizationId, input.workflowId);
  await assertAutomationRefs(organizationId, input.workflowId, input.trigger, input.action);

  const { triggerType, ...triggerConfig } = input.trigger;
  const { actionType, ...actionConfig } = input.action;
  const count = await db.workflowAutomation.count({ where: { workflowId: input.workflowId, organizationId } });
  return db.workflowAutomation.create({
    data: {
      organizationId,
      workflowId: input.workflowId,
      name: input.name,
      enabled: input.enabled,
      order: count,
      triggerType,
      triggerConfig: triggerConfig as Prisma.InputJsonValue,
      actionType,
      actionConfig: actionConfig as Prisma.InputJsonValue,
    },
  });
}

export async function updateAutomation(organizationId: string, viewer: Viewer, input: UpdateAutomationInput) {
  requireCan(viewer.role, "workflow:manage");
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

  const { triggerType, ...triggerConfig } = trigger;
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
  requireCan(viewer.role, "workflow:manage");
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
    const t = a.triggerConfig as FieldTriggerConfig;
    if (t.stageId !== stageId || t.templateId !== submission.templateId) return false;
    const expected = t.otherFieldId !== undefined ? answers[t.otherFieldId] : t.value;
    return fieldMatches(t.op, answers[t.fieldId], expected);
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
  caseId: string,
  triggeredBy: string,
) {
  const round = { movedInRound: false };
  for (const automation of automations) {
    await executeAutomation(tx, organizationId, automation, caseId, triggeredBy, round);
  }
}

async function executeAutomation(
  tx: Prisma.TransactionClient,
  organizationId: string,
  automation: WorkflowAutomation,
  caseId: string,
  triggeredBy: string,
  round: { movedInRound: boolean },
) {
  const outcome = await runAction(tx, organizationId, automation, caseId, round);
  await tx.workflowAutomationRun.create({
    data: {
      organizationId,
      automationId: automation.id,
      caseId,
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
  caseId: string,
  round: { movedInRound: boolean },
): Promise<ActionOutcome> {
  const action = { actionType: automation.actionType, ...(automation.actionConfig as object) } as ActionConfigStored;
  // Lê de novo a cada ação: uma automação anterior da rodada pode ter mudado o caso.
  const row = await tx.workflowCase.findFirst({
    where: { id: caseId, organizationId },
    include: { workflow: true, transitions: { orderBy: { createdAt: "asc" } } },
  });
  if (!row) return { result: "error", detail: "Caso não encontrado." };

  if (action.actionType === "FLAG") {
    await tx.workflowCase.update({ where: { id: caseId }, data: { flagColor: action.color } });
    return { result: "ok", detail: `Alerta ${action.color}` };
  }

  if (action.actionType === "NOTIFY") {
    const group = await tx.group.findFirst({ where: { id: action.groupId, organizationId }, select: { id: true, name: true } });
    if (!group) return { result: "error", detail: "O grupo não existe mais." };
    const stage = await tx.workflowStage.findFirst({ where: { id: row.currentStageId }, select: { name: true } });
    await tx.workflowNotification.create({
      data: {
        organizationId,
        workflowId: row.workflowId,
        caseId,
        groupId: group.id,
        message: `${automation.name}: ${row.identifier ?? "caso sem identificação"} em ${stage?.name ?? "etapa"}`,
      },
    });
    return { result: "ok", detail: `Aviso para ${group.name}` };
  }

  // MOVE_CASE
  if (row.completedAt) return { result: "blocked", detail: "O caso já está concluído." };
  if (round.movedInRound) return { result: "skipped", detail: "Outra automação já moveu este caso nesta rodada." };
  if (action.targetStageId === row.currentStageId) return { result: "skipped", detail: "O caso já está nesta etapa." };

  const stages = await tx.workflowStage.findMany({
    where: { workflowId: row.workflowId, organizationId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      forms: {
        orderBy: { order: "asc" },
        select: { templateId: true, required: true, template: { select: { title: true } } },
      },
    },
  });
  const target = stages.find((s) => s.id === action.targetStageId);
  if (!target) return { result: "error", detail: "A etapa de destino não existe mais." };

  const plan = planMove({
    stageIds: stages.map((s) => s.id),
    currentStageId: row.currentStageId,
    targetStageId: action.targetStageId,
    completed: false,
    // Automação nunca volta nem reabre: essas movimentações exigem o usuário.
    rules: { allowBackward: false, allowSkipStages: row.workflow.allowSkipStages, allowReopen: false },
  });
  if (!plan.ok) return { result: "blocked", detail: AUTOMATION_MOVE_MESSAGES[plan.code] };

  const gate = stages.find((s) => s.id === plan.gateStageId);
  if (!gate) return { result: "error", detail: "Etapa atual não encontrada." };
  const enteredAt = enteredAtFor(row.transitions, gate.id, row.createdAt);
  // Lê dentro da transação: o envio que disparou a automação ainda não está commitado.
  const submissions = await tx.formSubmission.findMany({
    where: { organizationId, caseId, stageId: gate.id, createdAt: { gte: enteredAt } },
    select: { templateId: true },
  });
  const required = gate.forms.filter((f) => f.required);
  const missingIds = missingRequiredTemplates(
    required.map((f) => f.templateId),
    submissions,
  );
  if (missingIds.length > 0) {
    const titles = missingIds.map((id) => required.find((f) => f.templateId === id)?.template.title ?? id);
    return { result: "blocked", detail: `Faltam formulários obrigatórios: ${titles.join(", ")}.` };
  }

  await tx.workflowCase.update({ where: { id: caseId }, data: { currentStageId: target.id } });
  await tx.workflowCaseTransition.create({
    data: {
      organizationId,
      caseId,
      fromStageId: row.currentStageId,
      toStageId: target.id,
      skipped: plan.skipped,
      reopened: false,
      actorId: null,
      automationId: automation.id,
    },
  });
  round.movedInRound = true;
  return { result: "ok", detail: `Movido para ${target.name}` };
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
    const cases = await db.workflowCase.findMany({
      where: {
        workflowId: automation.workflowId,
        organizationId: automation.organizationId,
        currentStageId: config.stageId,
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
          where: { automationId: automation.id, caseId: c.id, triggeredBy },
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
