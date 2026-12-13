import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { assertAreaInOrg, getViewerGroups, resolveGroups } from "@/lib/modules/access/service";
import { can, type Role } from "@/lib/modules/permissions";
import { CHOICE_FIELD_TYPES, validateAnswers } from "./constants";
import type {
  CreateFormTemplateInput,
  ReplaceFieldsInput,
  SetTemplateAccessInput,
  SubmitFormInput,
  UpdateFormTemplateInput,
} from "./schemas";

export class FormError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "INVALID_ANSWERS" | "HAS_SUBMISSIONS" | "TEMPLATE_INACTIVE" | "AREA_MISMATCH",
  ) {
    super(message);
    this.name = "FormError";
  }
}

function notFound(entity: string): never {
  throw new FormError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

const FIELD_SELECT = {
  id: true,
  order: true,
  type: true,
  label: true,
  required: true,
  options: true,
} as const;

// ── Template ─────────────────────────────────────────────────────────

export type Viewer = { userId: string; role: Role };

/**
 * Formulários que o usuário pode ver. `null` = sem restrição (quem gerencia
 * formulários). Para os demais: o formulário precisa ter sido liberado a um
 * grupo do usuário, e esse grupo precisa ser da mesma área do formulário —
 * a não ser que o formulário seja Corporativo.
 */
export async function visibleTemplateIds(organizationId: string, viewer: Viewer): Promise<string[] | null> {
  if (can(viewer.role, "form:manage")) return null;
  const groups = await getViewerGroups(organizationId, viewer.userId);
  if (groups.length === 0) return [];
  const candidates = await db.formTemplate.findMany({
    where: { organizationId, groupAccess: { some: { groupId: { in: groups.map((g) => g.id) } } } },
    select: { id: true, areaId: true, isCorporate: true, groupAccess: { select: { groupId: true } } },
  });
  return candidates
    .filter((t) =>
      t.groupAccess.some((a) => {
        const group = groups.find((g) => g.id === a.groupId);
        return !!group && (t.isCorporate || group.areaId === t.areaId);
      }),
    )
    .map((t) => t.id);
}

export async function assertTemplateVisible(organizationId: string, viewer: Viewer, templateId: string) {
  const ids = await visibleTemplateIds(organizationId, viewer);
  if (ids && !ids.includes(templateId)) notFound("Formulário");
}

export async function listTemplates(
  organizationId: string,
  viewer: Viewer,
  opts?: { onlyActive?: boolean },
) {
  const ids = await visibleTemplateIds(organizationId, viewer);
  return db.formTemplate.findMany({
    where: {
      organizationId,
      ...(ids ? { id: { in: ids } } : {}),
      ...(opts?.onlyActive ? { isActive: true } : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      _count: { select: { fields: true, submissions: true } },
    },
  });
}

export async function getTemplateWithFields(organizationId: string, id: string) {
  const template = await db.formTemplate.findFirst({
    where: { id, organizationId },
    include: {
      fields: { orderBy: { order: "asc" }, select: FIELD_SELECT },
      area: { select: { id: true, name: true } },
      groupAccess: { select: { groupId: true } },
    },
  });
  if (!template) notFound("Formulário");
  return template;
}

export async function getVisibleTemplateWithFields(organizationId: string, viewer: Viewer, id: string) {
  await assertTemplateVisible(organizationId, viewer, id);
  return getTemplateWithFields(organizationId, id);
}

/**
 * Substitui a área, o marcador Corporativo e os grupos com acesso de uma vez.
 * Validado no conjunto inteiro: grupos de outra área só entram se o
 * formulário for Corporativo.
 */
export async function setTemplateAccess(organizationId: string, input: SetTemplateAccessInput) {
  const template = await db.formTemplate.findFirst({
    where: { id: input.templateId, organizationId },
    select: { id: true },
  });
  if (!template) notFound("Formulário");
  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);

  const groupIds = [...new Set(input.groupIds)];
  const groups = groupIds.length ? await resolveGroups(organizationId, groupIds) : [];
  if (!input.isCorporate && groups.some((g) => g.areaId !== input.areaId)) {
    throw new FormError(
      "Grupos de outra área só podem ter acesso se o formulário for Corporativo.",
      "AREA_MISMATCH",
    );
  }

  await db.$transaction([
    db.formTemplate.update({
      where: { id: input.templateId },
      data: { areaId: input.areaId, isCorporate: input.isCorporate },
    }),
    db.formGroupAccess.deleteMany({ where: { templateId: input.templateId } }),
    db.formGroupAccess.createMany({
      data: groupIds.map((groupId) => ({ organizationId, templateId: input.templateId, groupId })),
    }),
  ]);
  return getTemplateWithFields(organizationId, input.templateId);
}

export async function createTemplate(
  organizationId: string,
  createdById: string,
  input: CreateFormTemplateInput,
) {
  return db.formTemplate.create({
    data: {
      organizationId,
      createdById,
      title: input.title,
      description: input.description ?? null,
    },
  });
}

export async function updateTemplate(
  organizationId: string,
  id: string,
  input: UpdateFormTemplateInput,
) {
  const { count } = await db.formTemplate.updateMany({
    where: { id, organizationId },
    data: {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
    },
  });
  if (count === 0) notFound("Formulário");
  return db.formTemplate.findUniqueOrThrow({ where: { id } });
}

/**
 * Substitui a lista inteira de campos — mais simples que reconciliar
 * add/edit/remove/reorder individualmente. Campos com `id` existente
 * são atualizados no lugar (preserva o vínculo com submissões
 * antigas via `FormSubmission.answers[fieldId]`); campos sem `id`
 * são criados; campos que não vieram na lista são excluídos.
 */
export async function replaceFields(organizationId: string, input: ReplaceFieldsInput) {
  const template = await db.formTemplate.findFirst({
    where: { id: input.templateId, organizationId },
    select: { id: true },
  });
  if (!template) notFound("Formulário");

  const existing = await db.formField.findMany({
    where: { templateId: input.templateId },
    select: { id: true },
  });
  const keepIds = new Set(input.fields.map((f) => f.id).filter(Boolean));
  const toDelete = existing.filter((f) => !keepIds.has(f.id)).map((f) => f.id);

  await db.$transaction(async (tx) => {
    if (toDelete.length > 0) {
      await tx.formField.deleteMany({ where: { id: { in: toDelete }, templateId: input.templateId } });
    }
    for (let i = 0; i < input.fields.length; i++) {
      const f = input.fields[i];
      const options = f.options && CHOICE_FIELD_TYPES.has(f.type) ? f.options : undefined;
      if (f.id) {
        await tx.formField.updateMany({
          where: { id: f.id, templateId: input.templateId, organizationId },
          data: { order: i, type: f.type, label: f.label, required: f.required, options },
        });
      } else {
        await tx.formField.create({
          data: {
            organizationId,
            templateId: input.templateId,
            order: i,
            type: f.type,
            label: f.label,
            required: f.required,
            options,
          },
        });
      }
    }
  });

  return getTemplateWithFields(organizationId, input.templateId);
}

export async function deleteTemplate(organizationId: string, id: string) {
  const submissionCount = await db.formSubmission.count({
    where: { templateId: id, organizationId },
  });
  if (submissionCount > 0) {
    throw new FormError(
      "Este formulário já tem coletas registradas — desative em vez de excluir (preserva o histórico).",
      "HAS_SUBMISSIONS",
    );
  }
  const { count } = await db.formTemplate.deleteMany({ where: { id, organizationId } });
  if (count === 0) notFound("Formulário");
}

// ── Submissão (coleta) ───────────────────────────────────────────────

export type SubmissionScope = { submittedById: string } | undefined;

/** Quem gerencia formulários vê todas as coletas; os demais só as que enviaram. */
export function submissionScopeFor(role: Role, userId: string): SubmissionScope {
  return can(role, "form:manage") ? undefined : { submittedById: userId };
}

export function listSubmissions(organizationId: string, templateId: string, scope?: SubmissionScope) {
  return db.formSubmission.findMany({
    where: { organizationId, templateId, ...scope },
    orderBy: { createdAt: "desc" },
    include: { submittedBy: { select: { id: true, name: true, email: true } } },
  });
}

export async function getSubmission(organizationId: string, id: string, scope?: SubmissionScope) {
  const submission = await db.formSubmission.findFirst({
    where: { id, organizationId, ...scope },
    include: {
      submittedBy: { select: { id: true, name: true, email: true } },
      template: { select: { id: true, title: true } },
    },
  });
  if (!submission) notFound("Coleta");
  return submission;
}

/**
 * Registra uma coleta. Valida `answers` contra os campos do
 * template no momento do envio (não no momento do preenchimento —
 * relevante para o fluxo offline: o app pode ter ficado minutos ou
 * horas com o formulário preenchido na fila antes de conseguir
 * enviar; se o template mudou nesse meio tempo, o erro aparece aqui,
 * e o app mantém o item na fila para o usuário corrigir).
 */
export type SubmissionLink = { caseId: string; stageId: string };

/**
 * Valida e grava um envio dentro de uma transação. O workflow chama esta
 * função dentro da mesma transação que cria/move o caso, para que caso e
 * envio fiquem consistentes. `link` vem só do módulo de workflows (já
 * validou etapa e caso); `submitFormAction` nunca o recebe.
 */
export async function createSubmissionInTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  submittedById: string | null,
  input: SubmitFormInput,
  link?: SubmissionLink,
) {
  const template = await tx.formTemplate.findFirst({
    where: { id: input.templateId, organizationId },
    include: { fields: { select: FIELD_SELECT } },
  });
  if (!template) notFound("Formulário");
  if (!template.isActive) {
    throw new FormError("Este formulário foi desativado e não aceita novas coletas.", "TEMPLATE_INACTIVE");
  }

  const error = validateAnswers(template.fields, input.answers as Record<string, unknown>);
  if (error) {
    throw new FormError(error, "INVALID_ANSWERS");
  }

  return tx.formSubmission.create({
    data: {
      organizationId,
      templateId: input.templateId,
      submittedById,
      answers: input.answers as never,
      clientSubmittedAt: input.clientSubmittedAt ? new Date(input.clientSubmittedAt) : null,
      caseId: link?.caseId ?? null,
      stageId: link?.stageId ?? null,
    },
  });
}

export async function submitForm(organizationId: string, submittedById: string | null, input: SubmitFormInput) {
  return db.$transaction((tx) => createSubmissionInTx(tx, organizationId, submittedById, input));
}

/** Resumo de formulários (título, status e campos) para o módulo de workflows. */
export async function listTemplateSummaries(organizationId: string, templateIds: string[]) {
  return db.formTemplate.findMany({
    where: { organizationId, id: { in: templateIds } },
    select: {
      id: true,
      title: true,
      isActive: true,
      fields: { select: FIELD_SELECT, orderBy: { order: "asc" } },
    },
  });
}

/** Envios de um caso de workflow, em ordem cronológica. */
export async function listCaseSubmissions(organizationId: string, caseId: string) {
  return db.formSubmission.findMany({
    where: { organizationId, caseId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      templateId: true,
      stageId: true,
      answers: true,
      createdAt: true,
      clientSubmittedAt: true,
      template: { select: { title: true } },
    },
  });
}

/** Templates de formulário que ainda existem na organização, com ids normalizados. */
export async function countTemplatesInOrg(organizationId: string, templateIds: string[]) {
  return db.formTemplate.count({ where: { organizationId, id: { in: templateIds } } });
}
