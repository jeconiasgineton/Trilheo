import { db } from "@/lib/db";
import { can, type Action, type Role } from "@/lib/modules/permissions";
import { parseSearchQuery } from "./query";
import { listWorkflows } from "@/lib/modules/workflow/service";

export const SEARCH_TYPES = ["TASK", "IDEA", "BUSINESS_CASE", "RETROSPECTIVE"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export const SEARCH_TYPE_LABELS: Record<SearchType, string> = {
  TASK: "Tarefas",
  IDEA: "Ideias",
  BUSINESS_CASE: "Business cases",
  RETROSPECTIVE: "Encerramentos",
};

/** Permissão exigida para ver cada tipo (ver permissions/actions.ts). */
export const SEARCH_POLICY: Record<SearchType, Action> = {
  TASK: "search:task",
  IDEA: "search:idea",
  BUSINESS_CASE: "search:businessCase",
  RETROSPECTIVE: "search:retrospective",
};

export type SearchItem = { id: string; title: string; subtitle: string; href: string };
export type SearchGroup = { type: SearchType; label: string; items: SearchItem[] };

export const SEARCH_LIMIT_PER_TYPE = 8;

export type SearchInput = {
  organizationId: string;
  orgSlug: string;
  /** Quem busca: só tarefas e retrospectivas de workflows que essa pessoa vê. */
  userId: string;
  role: Role;
  query: string | null | undefined;
  /** Substitui a checagem por papel (usado em testes e para regras futuras). */
  canSee?: (type: SearchType) => boolean;
  limit?: number;
};

/**
 * Busca global na organização. Cada tipo só é consultado se o papel pode
 * vê-lo, e sempre filtrado por organizationId. Consulta curta retorna [].
 */
export async function searchOrganization(input: SearchInput): Promise<SearchGroup[]> {
  const terms = parseSearchQuery(input.query);
  if (!terms) return [];

  const org = input.organizationId;
  const slug = input.orgSlug;
  const take = input.limit ?? SEARCH_LIMIT_PER_TYPE;
  const canSee = input.canSee ?? ((type: SearchType) => can(input.role, SEARCH_POLICY[type]));
  const byTitle = terms.map((t) => ({ title: { contains: t, mode: "insensitive" as const } }));
  const visibleWorkflowIds = (await listWorkflows(org, { userId: input.userId, role: input.role })).map((w) => w.id);

  const [tasks, ideas, cases, retros] = await Promise.all([
    canSee("TASK")
      ? db.task.findMany({
          where: { organizationId: org, workflowId: { in: visibleWorkflowIds }, AND: byTitle },
          orderBy: { updatedAt: "desc" },
          take,
          select: {
            id: true,
            title: true,
            workflow: { select: { id: true, name: true, folder: { select: { spaceId: true } } } },
          },
        })
      : [],
    canSee("IDEA")
      ? db.idea.findMany({
          where: { organizationId: org, AND: byTitle },
          orderBy: { updatedAt: "desc" },
          take,
          select: { id: true, title: true, boardId: true, board: { select: { name: true } } },
        })
      : [],
    canSee("BUSINESS_CASE")
      ? db.businessCase.findMany({
          where: { organizationId: org, AND: byTitle },
          orderBy: { updatedAt: "desc" },
          take,
          select: {
            id: true,
            title: true,
            idea: { select: { id: true, title: true, boardId: true } },
          },
        })
      : [],
    canSee("RETROSPECTIVE")
      ? db.projectRetrospective.findMany({
          where: {
            organizationId: org,
            workflowId: { in: visibleWorkflowIds },
            AND: terms.map((t) => ({
              OR: [
                { whatWorked: { contains: t, mode: "insensitive" as const } },
                { whatDidnt: { contains: t, mode: "insensitive" as const } },
                { replicate: { contains: t, mode: "insensitive" as const } },
                { businessCase: { title: { contains: t, mode: "insensitive" as const } } },
              ],
            })),
          },
          orderBy: { closedAt: "desc" },
          take,
          select: {
            id: true,
            outcome: true,
            workflow: { select: { name: true } },
            businessCase: { select: { title: true } },
          },
        })
      : [],
  ]);

  const groups: SearchGroup[] = [];
  if (canSee("TASK")) {
    groups.push({
      type: "TASK",
      label: SEARCH_TYPE_LABELS.TASK,
      items: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        subtitle: t.workflow.name,
        href: `/${slug}/workflows/${t.workflow.id}/task/${t.id}`,
      })),
    });
  }
  if (canSee("IDEA")) {
    groups.push({
      type: "IDEA",
      label: SEARCH_TYPE_LABELS.IDEA,
      items: ideas.map((i) => ({
        id: i.id,
        title: i.title,
        subtitle: i.board.name,
        href: `/${slug}/innovation/${i.boardId}/idea/${i.id}`,
      })),
    });
  }
  if (canSee("BUSINESS_CASE")) {
    groups.push({
      type: "BUSINESS_CASE",
      label: SEARCH_TYPE_LABELS.BUSINESS_CASE,
      items: cases.map((c) => ({
        id: c.id,
        title: c.title,
        subtitle: `Ideia: ${c.idea.title}`,
        href: `/${slug}/innovation/${c.idea.boardId}/idea/${c.idea.id}`,
      })),
    });
  }
  if (canSee("RETROSPECTIVE")) {
    groups.push({
      type: "RETROSPECTIVE",
      label: SEARCH_TYPE_LABELS.RETROSPECTIVE,
      items: retros.map((r) => ({
        id: r.id,
        title: r.businessCase.title,
        subtitle: `Lista: ${r.workflow.name}`,
        href: `/${slug}/knowledge`,
      })),
    });
  }
  return groups.filter((g) => g.items.length > 0);
}
