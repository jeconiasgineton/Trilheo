import { db } from "@/lib/db";
import { can, PermissionError, requirePermission, roleAtLeast, type Action, type Role } from "@/lib/modules/permissions";

export type AccessViewer = { userId: string; role: Role };

/**
 * Ids dos workspaces que a pessoa pode ver nesta organização.
 * `null` = todos (quem tem `workspace:viewAll`, ou seja ADMIN e OWNER).
 * Os demais veem só os workspaces em que foram adicionados.
 */
export async function visibleWorkspaceIds(
  organizationId: string,
  viewer: AccessViewer,
): Promise<string[] | null> {
  if (can(viewer.role, "workspace:viewAll")) return null;
  const rows = await db.workspaceMember.findMany({
    where: { organizationId, userId: viewer.userId },
    select: { workspaceId: true },
  });
  return rows.map((r) => r.workspaceId);
}

/** Filtro Prisma para workspaces visíveis (combine com organizationId). */
export function workspaceVisibilityWhere(ids: string[] | null): { id?: { in: string[] } } {
  return ids === null ? {} : { id: { in: ids } };
}

export function canSeeWorkspace(ids: string[] | null, workspaceId: string): boolean {
  return ids === null || ids.includes(workspaceId);
}

// ── Papel efetivo e guarda de ações ─────────────────────────────────

/** Alvo de uma ação: a partir dele descobrimos o workspace em que ela acontece. */
export type WorkspaceTarget =
  | { workspaceId: string }
  | { spaceId: string }
  | { folderId: string }
  | { workflowId: string }
  | { taskId: string }
  | { phaseId: string }
  | { automationId: string };

/**
 * Papel efetivo da pessoa dentro de um workspace. ADMIN e OWNER mantêm o papel
 * da organização. Os demais ficam com o menor entre o papel da organização e o
 * papel no workspace (quem é só convidado no workspace não age como líder lá).
 * Sem vínculo com o workspace, não há papel (null).
 */
export async function effectiveWorkspaceRole(
  organizationId: string,
  viewer: AccessViewer,
  workspaceId: string,
): Promise<Role | null> {
  if (can(viewer.role, "workspace:viewAll")) return viewer.role;
  const membership = await db.workspaceMember.findFirst({
    where: { organizationId, workspaceId, userId: viewer.userId },
    select: { role: true },
  });
  if (!membership) return null;
  const wsRole = membership.role as Role;
  return roleAtLeast(viewer.role, wsRole) ? wsRole : viewer.role;
}

/** Workspace ao qual o alvo pertence nesta organização (null se não existe). */
export async function workspaceIdOf(organizationId: string, target: WorkspaceTarget): Promise<string | null> {
  if ("workspaceId" in target) {
    const ws = await db.workspace.findFirst({ where: { id: target.workspaceId, organizationId }, select: { id: true } });
    return ws?.id ?? null;
  }
  if ("spaceId" in target) {
    const space = await db.space.findFirst({ where: { id: target.spaceId, organizationId }, select: { workspaceId: true } });
    return space?.workspaceId ?? null;
  }
  if ("folderId" in target) {
    const folder = await db.folder.findFirst({
      where: { id: target.folderId, organizationId },
      select: { space: { select: { workspaceId: true } } },
    });
    return folder?.space.workspaceId ?? null;
  }
  if ("workflowId" in target) {
    const wf = await db.workflow.findFirst({
      where: { id: target.workflowId, organizationId },
      select: { folder: { select: { space: { select: { workspaceId: true } } } } },
    });
    return wf?.folder.space.workspaceId ?? null;
  }
  if ("phaseId" in target) {
    // A fase de um workflow fica no pipeline de mesmo id do workflow.
    const phase = await db.pipelinePhase.findFirst({
      where: { id: target.phaseId, organizationId },
      select: { pipelineId: true },
    });
    if (!phase) return null;
    return workspaceIdOf(organizationId, { workflowId: phase.pipelineId });
  }
  if ("automationId" in target) {
    const automation = await db.workflowAutomation.findFirst({
      where: { id: target.automationId, organizationId },
      select: { workflowId: true },
    });
    if (!automation) return null;
    return workspaceIdOf(organizationId, { workflowId: automation.workflowId });
  }
  const task = await db.task.findFirst({
    where: { id: target.taskId, organizationId },
    select: { workflow: { select: { folder: { select: { space: { select: { workspaceId: true } } } } } } },
  });
  return task?.workflow.folder.space.workspaceId ?? null;
}

/**
 * Exige a permissão `action` no workspace do alvo, com o papel efetivo da pessoa.
 * Quem não vê o workspace recebe o mesmo erro de "sem permissão" (não revela que o item existe).
 */
export async function assertTargetAction(
  organizationId: string,
  viewer: AccessViewer,
  target: WorkspaceTarget,
  action: Action,
): Promise<void> {
  const workspaceId = await workspaceIdOf(organizationId, target);
  const role = workspaceId ? await effectiveWorkspaceRole(organizationId, viewer, workspaceId) : null;
  if (!workspaceId || !role) throw new PermissionError(viewer.role, action);
  requirePermission(role, action);
}

/** O alvo está num workspace que a pessoa vê? Para telas de leitura. */
export async function canViewTarget(
  organizationId: string,
  viewer: AccessViewer,
  target: WorkspaceTarget,
): Promise<boolean> {
  const workspaceId = await workspaceIdOf(organizationId, target);
  if (!workspaceId) return false;
  return canSeeWorkspace(await visibleWorkspaceIds(organizationId, viewer), workspaceId);
}

/**
 * Quem cria algo na pasta padrão da organização passa a fazer parte do workspace dela
 * (como gestor). Sem isso, a pessoa criaria o workflow e não conseguiria mais gerenciá-lo.
 */
export async function joinWorkspaceOfFolder(organizationId: string, folderId: string, userId: string): Promise<void> {
  const folder = await db.folder.findFirst({
    where: { id: folderId, organizationId },
    select: { space: { select: { workspaceId: true } } },
  });
  if (!folder) return;
  await db.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: folder.space.workspaceId, userId } },
    create: { organizationId, workspaceId: folder.space.workspaceId, userId, role: "GESTOR" },
    update: {},
  });
}
