import { db } from "@/lib/db";
import { listWorkflows, type Viewer } from "@/lib/modules/workflow/service";
import { visibleWorkspaceIds, workspaceVisibilityWhere } from "@/lib/modules/workspace/access";

export type NavWorkflow = { id: string; name: string };
export type NavSpace = { id: string; name: string; workflows: NavWorkflow[] };
export type NavWorkspace = { id: string; name: string; spaces: NavSpace[] };

/**
 * Árvore de navegação lateral: workspaces → espaços → workflows visíveis.
 * Espaços aparecem mesmo sem workflows (para o usuário achar onde criar um).
 * Só entram workflows que o usuário pode ver, pela mesma regra de listWorkflows.
 */
export async function getNavTree(
  organizationId: string,
  viewer: { userId: string; role: string },
): Promise<NavWorkspace[]> {
  const role = viewer.role as Viewer["role"];
  const visible = await listWorkflows(organizationId, { userId: viewer.userId, role });
  const visibleIds = visible.map((w) => w.id);
  const wsIds = await visibleWorkspaceIds(organizationId, { userId: viewer.userId, role });

  const [workspaces, spaces, workflows] = await Promise.all([
    db.workspace.findMany({
      where: { organizationId, ...workspaceVisibilityWhere(wsIds) },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    }),
    db.space.findMany({
      where: { organizationId, ...(wsIds === null ? {} : { workspaceId: { in: wsIds } }) },
      orderBy: { order: "asc" },
      select: { id: true, name: true, workspaceId: true },
    }),
    visibleIds.length
      ? db.workflow.findMany({
          where: { organizationId, id: { in: visibleIds } },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
          select: { id: true, name: true, folder: { select: { spaceId: true } } },
        })
      : Promise.resolve([]),
  ]);

  const workflowsBySpace = new Map<string, NavWorkflow[]>();
  for (const w of workflows) {
    const list = workflowsBySpace.get(w.folder.spaceId) ?? [];
    list.push({ id: w.id, name: w.name });
    workflowsBySpace.set(w.folder.spaceId, list);
  }

  return workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    spaces: spaces
      .filter((s) => s.workspaceId === w.id)
      .map((s) => ({ id: s.id, name: s.name, workflows: workflowsBySpace.get(s.id) ?? [] })),
  }));
}
