import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission, type Role } from "@/lib/modules/permissions";
import { computeOrderUpdates, isCompleteOrderSet } from "@/lib/modules/workspace/reorder";
import { DEFAULT_TASK_PHASES, normalizePhaseName, statusForPhase } from "./task-phases";

export class PhaseError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NOT_FOUND"
      | "DUPLICATE_NAME"
      | "LAST_PHASE"
      | "FINAL_PHASE"
      | "HAS_ITEMS"
      | "INVALID_TARGET"
      | "INVALID_ORDER"
      | "NOT_SUPPORTED",
  ) {
    super(message);
    this.name = "PhaseError";
  }
}

export type PhaseView = {
  id: string;
  name: string;
  order: number;
  color: string | null;
  semantic: string;
  isFinal: boolean;
  itemCount: number;
};

/**
 * Cria o pipeline de tarefas de uma lista com as fases padrão. Deve rodar na
 * mesma transação que a criação da lista, para nenhuma lista ficar sem fases.
 */
export async function createTaskPipelineForList(
  tx: Prisma.TransactionClient,
  organizationId: string,
  listId: string,
  listName: string,
): Promise<string> {
  const pipeline = await tx.pipeline.create({
    data: { organizationId, kind: "TASK", name: `Tarefas: ${listName}` },
    select: { id: true },
  });
  await tx.pipelinePhase.createMany({
    data: DEFAULT_TASK_PHASES.map((phase, order) => ({
      organizationId,
      pipelineId: pipeline.id,
      name: phase.name,
      order,
      semantic: phase.semantic,
      isFinal: phase.isFinal,
    })),
  });
  await tx.list.update({ where: { id: listId }, data: { pipelineId: pipeline.id } });
  return pipeline.id;
}

/** Pipeline de tarefas da lista, com as fases e a contagem de tarefas em cada uma. */
export async function getTaskPipelineForList(
  organizationId: string,
  listId: string,
): Promise<{ pipelineId: string; phases: PhaseView[] }> {
  const list = await db.list.findFirst({
    where: { id: listId, organizationId },
    select: { id: true, name: true, pipelineId: true },
  });
  if (!list) throw new PhaseError("Lista não encontrada.", "NOT_FOUND");
  let pipelineId = list.pipelineId;
  if (!pipelineId) {
    // Listas criadas antes da migração de fases: cria o pipeline na primeira leitura.
    pipelineId = await db.$transaction((tx) =>
      createTaskPipelineForList(tx, organizationId, list.id, list.name),
    );
  }
  const phases = await db.pipelinePhase.findMany({
    where: { pipelineId, organizationId },
    orderBy: { order: "asc" },
  });
  const counts = await db.task.groupBy({
    by: ["phaseId"],
    where: { listId, organizationId, phaseId: { not: null } },
    _count: { _all: true },
  });
  const countByPhase = new Map(counts.map((c) => [c.phaseId, c._count._all]));
  return {
    pipelineId,
    phases: phases.map((p) => ({
      id: p.id,
      name: p.name,
      order: p.order,
      color: p.color,
      semantic: p.semantic,
      isFinal: p.isFinal,
      itemCount: countByPhase.get(p.id) ?? 0,
    })),
  };
}

async function loadTaskPhase(organizationId: string, phaseId: string) {
  const phase = await db.pipelinePhase.findFirst({
    where: { id: phaseId, organizationId },
    include: { pipeline: { select: { id: true, kind: true } } },
  });
  if (!phase) throw new PhaseError("Fase não encontrada.", "NOT_FOUND");
  if (phase.pipeline.kind !== "TASK") {
    throw new PhaseError("Esta fase ainda não pode ser editada por aqui.", "NOT_SUPPORTED");
  }
  return phase;
}

async function assertNameFree(organizationId: string, pipelineId: string, name: string, exceptId?: string) {
  const siblings = await db.pipelinePhase.findMany({
    where: { organizationId, pipelineId, ...(exceptId && { id: { not: exceptId } }) },
    select: { name: true },
  });
  const wanted = normalizePhaseName(name);
  if (siblings.some((s) => normalizePhaseName(s.name) === wanted)) {
    throw new PhaseError("Já existe uma fase com este nome nesta lista.", "DUPLICATE_NAME");
  }
}

function cleanName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) throw new PhaseError("Dê um nome à fase.", "DUPLICATE_NAME");
  if (trimmed.length > 60) throw new PhaseError("Nome da fase muito longo (máximo 60 caracteres).", "DUPLICATE_NAME");
  return trimmed;
}

export async function createTaskPhase(
  organizationId: string,
  role: Role,
  pipelineId: string,
  input: { name: string; color?: string | null },
) {
  requirePermission(role, "list:update");
  const pipeline = await db.pipeline.findFirst({ where: { id: pipelineId, organizationId }, select: { kind: true } });
  if (!pipeline) throw new PhaseError("Pipeline não encontrado.", "NOT_FOUND");
  if (pipeline.kind !== "TASK") throw new PhaseError("Esta fase ainda não pode ser editada por aqui.", "NOT_SUPPORTED");
  const name = cleanName(input.name);
  await assertNameFree(organizationId, pipelineId, name);
  // Nova coluna entra antes da fase de conclusão (que continua por último).
  const phases = await db.pipelinePhase.findMany({
    where: { pipelineId, organizationId },
    select: { order: true, isFinal: true },
  });
  const openOrders = phases.filter((p) => !p.isFinal).map((p) => p.order);
  const insertAt = openOrders.length > 0 ? Math.max(...openOrders) + 1 : 0;
  return db.$transaction(async (tx) => {
    await tx.pipelinePhase.updateMany({
      where: { pipelineId, organizationId, order: { gte: insertAt } },
      data: { order: { increment: 1 } },
    });
    return tx.pipelinePhase.create({
      data: {
        organizationId,
        pipelineId,
        name,
        color: input.color ?? null,
        order: insertAt,
        semantic: "custom",
        isFinal: false,
      },
    });
  });
}

export async function renameTaskPhase(
  organizationId: string,
  role: Role,
  phaseId: string,
  input: { name: string; color?: string | null },
) {
  requirePermission(role, "list:update");
  const phase = await loadTaskPhase(organizationId, phaseId);
  const name = cleanName(input.name);
  await assertNameFree(organizationId, phase.pipelineId, name, phase.id);
  return db.pipelinePhase.update({
    where: { id: phase.id },
    data: { name, ...(input.color !== undefined && { color: input.color }) },
  });
}

/** Recebe o conjunto completo de fases do pipeline, na nova ordem. */
export async function reorderTaskPhases(
  organizationId: string,
  role: Role,
  pipelineId: string,
  orderedIds: string[],
) {
  requirePermission(role, "list:update");
  const phases = await db.pipelinePhase.findMany({
    where: { pipelineId, organizationId },
    select: { id: true },
  });
  if (!isCompleteOrderSet(phases.map((p) => p.id), orderedIds)) {
    throw new PhaseError("A nova ordem precisa conter todas as fases, uma vez cada.", "INVALID_ORDER");
  }
  await db.$transaction(
    computeOrderUpdates(orderedIds).map((u) =>
      db.pipelinePhase.updateMany({
        where: { id: u.id, pipelineId, organizationId },
        data: { order: u.order },
      }),
    ),
  );
}

/**
 * Exclui uma fase. Se ela tem tarefas, `moveToPhaseId` é obrigatório: as
 * tarefas vão para essa fase (mesmo pipeline) e recebem o status dela. A
 * fase de conclusão e a última fase do pipeline não podem ser excluídas.
 */
export async function deleteTaskPhase(
  organizationId: string,
  role: Role,
  phaseId: string,
  moveToPhaseId?: string | null,
) {
  requirePermission(role, "list:update");
  const phase = await loadTaskPhase(organizationId, phaseId);
  if (phase.isFinal) {
    throw new PhaseError("A fase de conclusão não pode ser excluída.", "FINAL_PHASE");
  }
  const siblings = await db.pipelinePhase.findMany({
    where: { pipelineId: phase.pipelineId, organizationId },
    select: { id: true, name: true, semantic: true },
  });
  if (siblings.length <= 1) {
    throw new PhaseError("A lista precisa ter ao menos uma fase.", "LAST_PHASE");
  }
  const itemCount = await db.task.count({ where: { organizationId, phaseId: phase.id } });

  await db.$transaction(async (tx) => {
    if (itemCount > 0) {
      if (!moveToPhaseId || moveToPhaseId === phase.id) {
        throw new PhaseError(
          `Esta fase tem ${itemCount} tarefa(s). Escolha para qual fase elas devem ir.`,
          "HAS_ITEMS",
        );
      }
      const target = siblings.find((s) => s.id === moveToPhaseId);
      if (!target) {
        throw new PhaseError("A fase de destino precisa estar na mesma lista.", "INVALID_TARGET");
      }
      await tx.task.updateMany({
        where: { organizationId, phaseId: phase.id },
        data: { phaseId: target.id, status: statusForPhase(target.semantic) },
      });
    }
    await tx.pipelinePhase.deleteMany({ where: { id: phase.id, organizationId } });
  });
  return { movedTasks: itemCount };
}

/** Fases de uma lista, para o editor de fases (inclui a fase de conclusão). */
export async function listTaskPhaseTargets(organizationId: string, pipelineId: string, exceptId: string) {
  return db.pipelinePhase.findMany({
    where: { pipelineId, organizationId, id: { not: exceptId } },
    orderBy: { order: "asc" },
    select: { id: true, name: true },
  });
}
