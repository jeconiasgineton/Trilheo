import { db } from "@/lib/db";
import { can } from "@/lib/modules/permissions";
import { getViewerGroups } from "@/lib/modules/access/service";

/**
 * Dados da tela inicial: tarefas abertas atribuídas à pessoa e avisos não lidos.
 * Avisos seguem a mesma regra da tela de workflow: gestor vê todos; os demais, só dos seus grupos.
 */
export async function getHomeSummary(organizationId: string, viewer: { userId: string; role: string }) {
  const role = viewer.role as Parameters<typeof can>[0];
  const manager = can(role, "workflow:manage");
  const groupIds = manager ? null : (await getViewerGroups(organizationId, viewer.userId)).map((g) => g.id);

  const openTasks = {
    organizationId,
    assigneeId: viewer.userId,
    completedAt: null,
    status: { not: "done" },
  };
  const unread = {
    organizationId,
    ...(groupIds ? { groupId: { in: groupIds } } : {}),
    reads: { none: { userId: viewer.userId } },
  };

  const [myTasks, myTaskCount, notifications, unreadCount] = await Promise.all([
    db.task.findMany({
      where: openTasks,
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      take: 20,
      select: {
        id: true,
        title: true,
        dueDate: true,
        identifier: true,
        phase: { select: { name: true } },
        workflow: { select: { id: true, name: true } },
      },
    }),
    db.task.count({ where: openTasks }),
    db.workflowNotification.findMany({
      where: unread,
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, message: true, createdAt: true, taskId: true, workflowId: true },
    }),
    db.workflowNotification.count({ where: unread }),
  ]);

  return { myTasks, myTaskCount, notifications, unreadCount };
}
