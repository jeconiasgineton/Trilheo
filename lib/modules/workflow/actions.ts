"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { FormError } from "@/lib/modules/forms/service";
import { PermissionError, type Role } from "@/lib/modules/permissions";
import * as service from "./service";
import { WorkflowError } from "./service";
import {
  createAutomationSchema,
  reorderAutomationsSchema,
  simulateAutomationSchema,
  updateAutomationSchema,
  completeCaseSchema,
  createStageSchema,
  createWorkflowSchema,
  moveCaseSchema,
  reorderStagesSchema,
  setStageFormsSchema,
  startCaseSchema,
  submitCaseFormSchema,
  updateStageSchema,
  updateWorkflowSchema,
} from "./schemas";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; retryable?: boolean };

async function withSession<T>(
  run: (session: { organizationId: string; role: Role; userId: string }) => Promise<T>,
): Promise<ActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    // Transitório: a coleta da fila offline fica guardada e tenta de novo depois do login.
    return { ok: false, error: "Sessão expirada. Faça login novamente.", retryable: true };
  }
  try {
    const data = await run({
      organizationId: session.user.organizationId,
      role: session.user.role,
      userId: session.user.id,
    });
    return { ok: true, data };
  } catch (err) {
    if (err instanceof WorkflowError || err instanceof FormError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof PermissionError) {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, data: unknown): { ok: true; value: T } | { ok: false; error: string } {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return { ok: true, value: parsed.data };
}

// ── Leitura ──────────────────────────────────────────────────────────

export async function listWorkflowsAction() {
  return withSession(({ organizationId, role, userId }) =>
    service.listWorkflows(organizationId, { userId, role }),
  );
}

export async function getWorkflowConfigAction(workflowId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.getWorkflowConfig(organizationId, { userId, role }, workflowId),
  );
}

export async function getBoardAction(workflowId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.getBoard(organizationId, { userId, role }, workflowId),
  );
}

export async function describeCaseAction(taskId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.describeCase(organizationId, { userId, role }, taskId),
  );
}

// ── Configuração ─────────────────────────────────────────────────────

export async function createWorkflowAction(formData: unknown) {
  const p = parse(createWorkflowSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.createWorkflow(organizationId, { userId, role }, p.value),
  );
}

export async function updateWorkflowAction(formData: unknown) {
  const p = parse(updateWorkflowSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.updateWorkflow(organizationId, { userId, role }, p.value),
  );
}

export async function deleteWorkflowAction(workflowId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.deleteWorkflow(organizationId, { userId, role }, workflowId),
  );
}

export async function createStageAction(formData: unknown) {
  const p = parse(createStageSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.createStage(organizationId, { userId, role }, p.value),
  );
}

export async function updateStageAction(formData: unknown) {
  const p = parse(updateStageSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.updateStage(organizationId, { userId, role }, p.value),
  );
}

export async function reorderStagesAction(formData: unknown) {
  const p = parse(reorderStagesSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.reorderStages(organizationId, { userId, role }, p.value),
  );
}

export async function getStageDeleteSummaryAction(stageId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.getStageDeleteSummary(organizationId, { userId, role }, stageId),
  );
}

export async function deleteStageAction(stageId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.deleteStage(organizationId, { userId, role }, stageId),
  );
}

export async function setStageFormsAction(formData: unknown) {
  const p = parse(setStageFormsSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.setStageForms(organizationId, { userId, role }, p.value),
  );
}

// ── Casos ────────────────────────────────────────────────────────────

export async function startCaseAction(formData: unknown) {
  const p = parse(startCaseSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.startCase(organizationId, { userId, role }, p.value),
  );
}

export async function submitCaseFormAction(formData: unknown) {
  const p = parse(submitCaseFormSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.submitCaseForm(organizationId, { userId, role }, p.value),
  );
}

export async function moveCaseAction(formData: unknown) {
  const p = parse(moveCaseSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.moveCase(organizationId, { userId, role }, p.value.taskId, p.value.targetStageId),
  );
}

export async function completeCaseAction(formData: unknown) {
  const p = parse(completeCaseSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.completeCase(organizationId, { userId, role }, p.value.taskId),
  );
}

// ── Automações (fase b) ──────────────────────────────────────────────

export async function createAutomationAction(formData: unknown) {
  const p = parse(createAutomationSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.createAutomation(organizationId, { userId, role }, p.value),
  );
}

export async function updateAutomationAction(formData: unknown) {
  const p = parse(updateAutomationSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.updateAutomation(organizationId, { userId, role }, p.value),
  );
}

export async function deleteAutomationAction(automationId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.deleteAutomation(organizationId, { userId, role }, automationId),
  );
}

export async function reorderAutomationsAction(formData: unknown) {
  const p = parse(reorderAutomationsSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.reorderAutomations(organizationId, { userId, role }, p.value),
  );
}

export async function simulateAutomationAction(formData: unknown) {
  const p = parse(simulateAutomationSchema, formData);
  if (!p.ok) return { ok: false as const, error: p.error };
  return withSession(({ organizationId, role, userId }) =>
    service.simulateAutomation(organizationId, { userId, role }, p.value),
  );
}

export async function markNotificationsReadAction(workflowId: string) {
  return withSession(({ organizationId, role, userId }) =>
    service.markNotificationsRead(organizationId, { userId, role }, workflowId),
  );
}
