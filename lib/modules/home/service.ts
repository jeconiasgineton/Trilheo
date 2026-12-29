import { db } from "@/lib/db";
import { can } from "@/lib/modules/permissions";
import { getViewerGroups } from "@/lib/modules/access/service";
import { listWorkflows } from "@/lib/modules/workflow/service";

type HomeViewer = { userId: string; role: string };

/** Início do dia (UTC) de `daysAgo` dias atrás. */
function startOfUtcDay(daysAgo: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d;
}

/**
 * Dados da tela inicial: tarefas abertas atribuídas à pessoa, avisos não lidos,
 * conclusões dos últimos 7 dias e os workflows visíveis com o progresso de cada um.
 * Avisos seguem a regra da tela de workflow: gestor vê todos; os demais, só dos seus grupos.
 */
export async function getHomeSummary(organizationId: string, viewer: HomeViewer) {
  const role = viewer.role as Parameters<typeof can>[0];
  const manager = can(role, "workflow:manage");
  const groupIds = manager ? null : (await getViewerGroups(organizationId, viewer.userId)).map((g) => g.id);
  const today = startOfUtcDay(0);
  const weekAgo = startOfUtcDay(6);

  // Tarefas só de workflows visíveis: quem saiu de um workspace não vê mais as tarefas dele.
  const visibleWorkflowIds = (await listWorkflows(organizationId, { userId: viewer.userId, role })).map((w) => w.id);
  const openTasks = {
    organizationId,
    assigneeId: viewer.userId,
    completedAt: null,
    status: { not: "done" },
    workflowId: { in: visibleWorkflowIds },
  };
  const unread = {
    organizationId,
    ...(groupIds ? { groupId: { in: groupIds } } : {}),
    reads: { none: { userId: viewer.userId } },
  };

  const [myTasks, myTaskCount, overdueCount, notifications, unreadCount, completedRows, visibleWorkflows] =
    await Promise.all([
      db.task.findMany({
        where: openTasks,
        orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        take: 30,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          identifier: true,
          phase: { select: { name: true, semantic: true, color: true } },
          workflow: { select: { id: true, name: true } },
          subtasks: { select: { status: true } },
          createdBy: { select: { name: true, email: true } },
        },
      }),
      db.task.count({ where: openTasks }),
      db.task.count({ where: { ...openTasks, dueDate: { lt: today } } }),
      db.workflowNotification.findMany({
        where: unread,
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, message: true, createdAt: true, taskId: true, workflowId: true },
      }),
      db.workflowNotification.count({ where: unread }),
      db.task.findMany({
        where: { organizationId, assigneeId: viewer.userId, completedAt: { gte: weekAgo } },
        select: { completedAt: true },
      }),
      listWorkflows(organizationId, { userId: viewer.userId, role: role as Parameters<typeof listWorkflows>[1]["role"] }),
    ]);

  // Conclusões por dia (7 dias, do mais antigo ao atual).
  const completedByDay = Array.from({ length: 7 }, (_, i) => {
    const start = startOfUtcDay(6 - i);
    const end = startOfUtcDay(5 - i);
    const count = completedRows.filter((t) => t.completedAt && t.completedAt >= start && t.completedAt < end).length;
    return { date: start.toISOString(), count };
  });
  const completedWeekCount = completedByDay.reduce((sum, d) => sum + d.count, 0);

  // Progresso por workflow visível: tarefas concluídas sobre o total.
  const visibleIds = visibleWorkflows.map((w) => w.id);
  const progressRows = visibleIds.length
    ? await db.task.groupBy({
        by: ["workflowId", "completedAt"],
        where: { organizationId, workflowId: { in: visibleIds }, parentTaskId: null },
        _count: { _all: true },
      })
    : [];
  const workflows = visibleWorkflows
    .map((w) => {
      const rows = progressRows.filter((r) => r.workflowId === w.id);
      const done = rows.filter((r) => r.completedAt !== null).reduce((s, r) => s + r._count._all, 0);
      const open = rows.filter((r) => r.completedAt === null).reduce((s, r) => s + r._count._all, 0);
      return { id: w.id, name: w.name, open, done, progress: done + open === 0 ? 0 : Math.round((done / (done + open)) * 100) };
    })
    .sort((a, b) => b.open - a.open)
    .slice(0, 3);

  return { myTasks, myTaskCount, overdueCount, notifications, unreadCount, completedByDay, completedWeekCount, workflows };
}
