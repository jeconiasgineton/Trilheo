import { db } from "@/lib/db";
import { recordActivity } from "@/lib/modules/activity/service";
import { isProjectConcluded } from "./concluded";
import type { ProjectOutcome } from "./constants";

export class ProjectError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "NOT_A_PROJECT" | "NOT_CONCLUDED" | "ALREADY_CLOSED",
  ) {
    super(message);
    this.name = "ProjectError";
  }
}

function notFound(entity: string): never {
  throw new ProjectError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

/**
 * Situação de encerramento de uma lista. `isProject` é falso quando a lista
 * não nasceu de um business case aprovado (não há projeto para encerrar).
 */
export async function getProjectClosure(organizationId: string, workflowId: string) {
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    select: { id: true, name: true },
  });
  if (!workflow) notFound("Workflow");

  const businessCase = await db.businessCase.findFirst({
    where: { organizationId, generatedWorkflowId: workflowId },
    select: { id: true, title: true },
  });
  if (!businessCase) {
    return { isProject: false as const, workflow, businessCase: null, total: 0, done: 0, concluded: false, retrospective: null };
  }

  const tasks = await db.task.findMany({
    where: { organizationId, workflowId },
    select: { status: true },
  });
  const retrospective = await db.projectRetrospective.findFirst({
    where: { organizationId, workflowId },
    select: {
      id: true,
      outcome: true,
      problemType: true,
      whatWorked: true,
      whatDidnt: true,
      replicate: true,
      closedAt: true,
      closedBy: { select: { name: true, email: true } },
    },
  });

  return {
    isProject: true as const,
    workflow,
    businessCase,
    total: tasks.length,
    done: tasks.filter((t) => t.status === "done").length,
    concluded: isProjectConcluded(tasks),
    retrospective,
  };
}

export type CloseProjectInput = {
  workflowId: string;
  outcome: ProjectOutcome;
  problemType?: string | null;
  whatWorked: string;
  whatDidnt: string;
  replicate: string;
};

/**
 * Encerra um projeto concluído, com lições aprendidas. Uma vez só por projeto
 * (workflowId é único). Grava o evento PROJECT_CLOSED no business case de origem,
 * na mesma transação.
 */
export async function closeProject(organizationId: string, actorId: string, input: CloseProjectInput) {
  try {
    return await db.$transaction(async (tx) => {
      const workflow = await tx.workflow.findFirst({
        where: { id: input.workflowId, organizationId },
        select: { id: true },
      });
      if (!workflow) notFound("Workflow");

      const businessCase = await tx.businessCase.findFirst({
        where: { organizationId, generatedWorkflowId: input.workflowId },
        select: { id: true, title: true },
      });
      if (!businessCase) {
        throw new ProjectError("Esta lista não é um projeto gerado por business case.", "NOT_A_PROJECT");
      }

      const existing = await tx.projectRetrospective.findFirst({
        where: { organizationId, workflowId: input.workflowId },
        select: { id: true },
      });
      if (existing) {
        throw new ProjectError("Este projeto já foi encerrado.", "ALREADY_CLOSED");
      }

      const tasks = await tx.task.findMany({
        where: { organizationId, workflowId: input.workflowId },
        select: { status: true },
      });
      if (!isProjectConcluded(tasks)) {
        throw new ProjectError("O projeto só pode ser encerrado quando todas as tarefas estiverem concluídas.", "NOT_CONCLUDED");
      }

      const retrospective = await tx.projectRetrospective.create({
        data: {
          organizationId,
          workflowId: input.workflowId,
          businessCaseId: businessCase.id,
          outcome: input.outcome,
          problemType: input.problemType?.trim() || null,
          whatWorked: input.whatWorked,
          whatDidnt: input.whatDidnt,
          replicate: input.replicate,
          closedById: actorId,
        },
      });

      await recordActivity(tx, {
        organizationId,
        entityType: "BUSINESS_CASE",
        entityId: businessCase.id,
        actorId,
        action: "PROJECT_CLOSED",
        payload: { outcome: input.outcome, workflowId: input.workflowId },
      });

      return retrospective;
    });
  } catch (err) {
    // Dois encerramentos simultâneos: o índice único em workflowId barra o segundo.
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") {
      throw new ProjectError("Este projeto já foi encerrado.", "ALREADY_CLOSED");
    }
    throw err;
  }
}

export type KnowledgeFilters = {
  q?: string | null;
  boardId?: string | null;
  problemType?: string | null;
};

/**
 * Lista pesquisável de encerramentos da organização. Texto busca em título do
 * business case, no que funcionou, no que não funcionou e no que replicar.
 */
export function listRetrospectives(organizationId: string, filters: KnowledgeFilters = {}) {
  const q = filters.q?.trim();
  return db.projectRetrospective.findMany({
    where: {
      organizationId,
      ...(filters.problemType ? { problemType: filters.problemType } : {}),
      ...(filters.boardId ? { businessCase: { idea: { boardId: filters.boardId } } } : {}),
      ...(q
        ? {
            OR: [
              { whatWorked: { contains: q, mode: "insensitive" } },
              { whatDidnt: { contains: q, mode: "insensitive" } },
              { replicate: { contains: q, mode: "insensitive" } },
              { businessCase: { title: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: { closedAt: "desc" },
    take: 100,
    select: {
      id: true,
      outcome: true,
      problemType: true,
      whatWorked: true,
      whatDidnt: true,
      replicate: true,
      closedAt: true,
      workflow: { select: { id: true, name: true } },
      businessCase: { select: { id: true, title: true, idea: { select: { id: true, boardId: true, title: true } } } },
      closedBy: { select: { name: true, email: true } },
    },
  });
}

/** Tipos de problema já usados na organização, para o filtro. */
export async function listProblemTypes(organizationId: string): Promise<string[]> {
  const rows = await db.projectRetrospective.findMany({
    where: { organizationId, problemType: { not: null } },
    distinct: ["problemType"],
    select: { problemType: true },
    orderBy: { problemType: "asc" },
  });
  return rows.map((r) => r.problemType as string);
}
