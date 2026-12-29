"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import type { Role } from "@/lib/modules/permissions";
import { assertTargetAction } from "@/lib/modules/workspace/access";
import * as phases from "./service";
import { PhaseError } from "./service";

export type PhaseActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

async function withSession<T>(
  run: (session: { organizationId: string; role: Role; id: string }) => Promise<T>,
): Promise<PhaseActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { ok: false, error: "Sessão expirada. Faça login novamente." };
  try {
    return { ok: true, data: await run(session.user) };
  } catch (err) {
    if (err instanceof PhaseError) return { ok: false, error: err.message };
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

function cleanName(name: string) {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 60) {
    throw new PhaseError("Use um nome de 1 a 60 caracteres.", "INVALID_ORDER");
  }
  return trimmed;
}

/** Fases do quadro de tarefas de uma lista. O pipeline é achado pela lista. */
/** Fases são do workflow: a permissão `list:update` é checada no workspace dele, com o papel efetivo da pessoa. */
async function onWorkflow(session: { organizationId: string; role: Role; id: string }, workflowId: string) {
  await assertTargetAction(session.organizationId, { userId: session.id, role: session.role }, { workflowId }, "list:update");
}

async function onPhase(session: { organizationId: string; role: Role; id: string }, phaseId: string) {
  await assertTargetAction(session.organizationId, { userId: session.id, role: session.role }, { phaseId }, "list:update");
}

export async function createTaskPhaseAction(input: { workflowId: string; name: string }) {
  return withSession(async (session) => {
    const { organizationId, role } = session;
    await onWorkflow(session, input.workflowId);
    const { pipelineId } = await phases.getTaskPipelineForList(organizationId, input.workflowId);
    return phases.createTaskPhase(organizationId, role, pipelineId, { name: cleanName(input.name) });
  });
}

export async function renameTaskPhaseAction(input: { phaseId: string; name: string }) {
  return withSession(async (session) => {
    await onPhase(session, input.phaseId);
    return phases.renameTaskPhase(session.organizationId, session.role, input.phaseId, { name: cleanName(input.name) });
  });
}

export async function reorderTaskPhasesAction(input: { workflowId: string; orderedIds: string[] }) {
  return withSession(async (session) => {
    const { organizationId, role } = session;
    await onWorkflow(session, input.workflowId);
    const { pipelineId } = await phases.getTaskPipelineForList(organizationId, input.workflowId);
    return phases.reorderTaskPhases(organizationId, role, pipelineId, input.orderedIds);
  });
}

export async function deleteTaskPhaseAction(input: { phaseId: string; moveToPhaseId: string | null }) {
  return withSession(async (session) => {
    await onPhase(session, input.phaseId);
    return phases.deleteTaskPhase(session.organizationId, session.role, input.phaseId, input.moveToPhaseId);
  });
}
