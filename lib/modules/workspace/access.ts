import { db } from "@/lib/db";
import { can, type Role } from "@/lib/modules/permissions";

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
