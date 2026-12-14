"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import type { Role } from "@/lib/modules/permissions";
import * as phases from "./service";
import { PhaseError } from "./service";

export type PhaseActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

async function withSession<T>(
  run: (session: { organizationId: string; role: Role }) => Promise<T>,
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
export async function createTaskPhaseAction(input: { workflowId: string; name: string }) {
  return withSession(async ({ organizationId, role }) => {
    const { pipelineId } = await phases.getTaskPipelineForList(organizationId, input.workflowId);
    return phases.createTaskPhase(organizationId, role, pipelineId, { name: cleanName(input.name) });
  });
}

export async function renameTaskPhaseAction(input: { phaseId: string; name: string }) {
  return withSession(({ organizationId, role }) =>
    phases.renameTaskPhase(organizationId, role, input.phaseId, { name: cleanName(input.name) }),
  );
}

export async function reorderTaskPhasesAction(input: { workflowId: string; orderedIds: string[] }) {
  return withSession(async ({ organizationId, role }) => {
    const { pipelineId } = await phases.getTaskPipelineForList(organizationId, input.workflowId);
    return phases.reorderTaskPhases(organizationId, role, pipelineId, input.orderedIds);
  });
}

export async function deleteTaskPhaseAction(input: { phaseId: string; moveToPhaseId: string | null }) {
  return withSession(({ organizationId, role }) =>
    phases.deleteTaskPhase(organizationId, role, input.phaseId, input.moveToPhaseId),
  );
}
