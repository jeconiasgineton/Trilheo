import { db } from "@/lib/db";
import { can, requirePermission, type Role } from "@/lib/modules/permissions";
import { canSeeWorkspace, visibleWorkspaceIds, type AccessViewer } from "./access";
import { WorkspaceError } from "./service";
import { WORKSPACE_ROLE_VALUES } from "./schemas";

/** Papéis que se podem dar dentro de um workspace. ADMIN e OWNER não entram: já veem todos. */
export type WorkspaceRole = (typeof WORKSPACE_ROLE_VALUES)[number];

/** Quem entra num workspace começa como convidado; só ADMIN e OWNER mudam o papel depois. */
const DEFAULT_ROLE: WorkspaceRole = "CONVIDADO";

async function assertWorkspaceVisible(organizationId: string, workspaceId: string, viewer: AccessViewer) {
  const ids = await visibleWorkspaceIds(organizationId, viewer);
  const workspace = await db.workspace.findFirst({ where: { id: workspaceId, organizationId }, select: { id: true } });
  if (!workspace || !canSeeWorkspace(ids, workspaceId)) {
    throw new WorkspaceError("Workspace não encontrado(a).", "NOT_FOUND");
  }
}

/**
 * Pessoas de um workspace e, para quem pode gerenciar, as candidatas a entrar
 * (membros da organização que ainda não estão nele e não são ADMIN/OWNER).
 */
export async function getWorkspaceMembersPanel(
  organizationId: string,
  workspaceId: string,
  viewer: AccessViewer,
) {
  await assertWorkspaceVisible(organizationId, workspaceId, viewer);
  const [members, orgMembers] = await Promise.all([
    db.workspaceMember.findMany({
      where: { organizationId, workspaceId },
      orderBy: { createdAt: "asc" },
      select: { role: true, user: { select: { id: true, name: true, email: true } } },
    }),
    db.organizationMember.findMany({
      where: { organizationId },
      select: { role: true, user: { select: { id: true, name: true, email: true } } },
    }),
  ]);
  const inWorkspace = new Set(members.map((m) => m.user.id));
  const canManage = can(viewer.role, "workspace:members");
  const candidates = canManage
    ? orgMembers
        .filter((m) => !inWorkspace.has(m.user.id) && m.role !== "OWNER" && m.role !== "ADMIN")
        .map((m) => ({ id: m.user.id, name: m.user.name, email: m.user.email }))
    : null;
  return {
    canManage,
    canChangeRole: can(viewer.role, "member:changeRole"),
    members: members.map((m) => ({
      id: m.user.id,
      name: m.user.name,
      email: m.user.email,
      role: m.role as WorkspaceRole,
    })),
    candidates,
  };
}

export async function addWorkspaceMember(
  organizationId: string,
  viewer: AccessViewer & { role: Role },
  workspaceId: string,
  userId: string,
) {
  requirePermission(viewer.role, "workspace:members");
  await assertWorkspaceVisible(organizationId, workspaceId, viewer);
  const target = await db.organizationMember.findFirst({
    where: { organizationId, userId },
    select: { role: true },
  });
  if (!target) throw new WorkspaceError("Pessoa não encontrada na organização.", "NOT_FOUND");
  if (target.role === "OWNER" || target.role === "ADMIN") {
    throw new WorkspaceError("ADMIN e OWNER já veem todos os workspaces.", "INVALID_MEMBER");
  }
  await db.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId, userId } },
    create: { organizationId, workspaceId, userId, role: DEFAULT_ROLE },
    update: {},
  });
}

export async function removeWorkspaceMember(
  organizationId: string,
  viewer: AccessViewer & { role: Role },
  workspaceId: string,
  userId: string,
) {
  requirePermission(viewer.role, "workspace:members");
  await assertWorkspaceVisible(organizationId, workspaceId, viewer);
  await db.workspaceMember.deleteMany({ where: { organizationId, workspaceId, userId } });
}

/** Papel dentro do workspace: só ADMIN e OWNER (`member:changeRole`), como o perfil da pessoa. */
export async function setWorkspaceMemberRole(
  organizationId: string,
  viewer: AccessViewer & { role: Role },
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
) {
  requirePermission(viewer.role, "member:changeRole");
  await assertWorkspaceVisible(organizationId, workspaceId, viewer);
  const { count } = await db.workspaceMember.updateMany({
    where: { organizationId, workspaceId, userId },
    data: { role },
  });
  if (count === 0) throw new WorkspaceError("Pessoa não está neste workspace.", "NOT_FOUND");
}
