import { db } from "@/lib/db";
import { listWorkflows, type Viewer } from "@/lib/modules/workflow/service";
import { visibleWorkspaceIds, workspaceVisibilityWhere } from "@/lib/modules/workspace/access";

const DAY = 86_400_000;

/** Início do dia (UTC) de `daysAgo` dias atrás (negativo = futuro). Mesma regra da tela inicial. */
function startOfUtcDay(daysAgo: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d;
}

export type OverviewMember = { id: string; name: string };

export type OverviewSpace = {
  id: string;
  name: string;
  workflowCount: number;
  open: number;
  done: number;
  late: number;
  today: number;
  /** Percentual de tarefas concluídas (0–100). */
  progress: number;
  /** Fase (não final) com mais tarefas atrasadas, ou null. */
  bottleneck: string | null;
  lastUpdate: string | null;
  members: OverviewMember[];
  extraMembers: number;
};

export type OverviewAttention = {
  taskId: string;
  workflowId: string;
  title: string;
  spaceName: string;
  dueDate: string;
  kind: "late" | "today";
  /** Dias de atraso (0 quando é hoje). */
  daysLate: number;
};

export type WorkspaceOverview = {
  workspaces: Array<{ id: string; name: string; spaces: OverviewSpace[] }>;
  totals: {
    spaces: number;
    workflows: number;
    open: number;
    today: number;
    late: number;
    /** Percentual de tarefas abertas que não estão atrasadas; null sem tarefas abertas. */
    onTimePct: number | null;
  };
  attention: OverviewAttention[];
};

/**
 * Visão geral da tela de Workspace. Só entram workflows visíveis ao usuário
 * (mesma regra de listWorkflows), tanto nas contagens quanto na lista de atenção.
 * Tarefas-filhas (subtarefas) não contam: cada tarefa de nível superior é um item.
 */
export async function getWorkspaceOverview(
  organizationId: string,
  viewer: { userId: string; role: string },
): Promise<WorkspaceOverview> {
  const role = viewer.role as Viewer["role"];
  const visible = await listWorkflows(organizationId, { userId: viewer.userId, role });
  const visibleIds = visible.map((w) => w.id);
  const wsIds = await visibleWorkspaceIds(organizationId, { userId: viewer.userId, role });
  const today = startOfUtcDay(0);
  const tomorrow = startOfUtcDay(-1);

  const [workspaces, spaces, workflows, tasks] = await Promise.all([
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
          select: { id: true, folder: { select: { spaceId: true } } },
        })
      : Promise.resolve([]),
    visibleIds.length
      ? db.task.findMany({
          where: { organizationId, workflowId: { in: visibleIds }, parentTaskId: null },
          select: {
            id: true,
            title: true,
            workflowId: true,
            completedAt: true,
            dueDate: true,
            updatedAt: true,
            assigneeId: true,
            phase: { select: { name: true, isFinal: true } },
            assignee: { select: { id: true, name: true, email: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const spaceByWorkflow = new Map(workflows.map((w) => [w.id, w.folder.spaceId]));
  const spaceNameById = new Map(spaces.map((s) => [s.id, s.name]));
  const workflowCountBySpace = new Map<string, number>();
  for (const w of workflows) {
    const sid = w.folder.spaceId;
    workflowCountBySpace.set(sid, (workflowCountBySpace.get(sid) ?? 0) + 1);
  }

  const summaries = new Map<string, OverviewSpace>();
  const lateByPhase = new Map<string, Map<string, number>>();
  const memberCount = new Map<string, Map<string, { name: string; count: number }>>();
  const attention: OverviewAttention[] = [];

  for (const s of spaces) {
    summaries.set(s.id, {
      id: s.id,
      name: s.name,
      workflowCount: workflowCountBySpace.get(s.id) ?? 0,
      open: 0,
      done: 0,
      late: 0,
      today: 0,
      progress: 0,
      bottleneck: null,
      lastUpdate: null,
      members: [],
      extraMembers: 0,
    });
    lateByPhase.set(s.id, new Map());
    memberCount.set(s.id, new Map());
  }

  for (const t of tasks) {
    const sid = spaceByWorkflow.get(t.workflowId);
    if (!sid) continue;
    const sum = summaries.get(sid);
    if (!sum) continue;

    if (sum.lastUpdate === null || new Date(sum.lastUpdate) < t.updatedAt) {
      sum.lastUpdate = t.updatedAt.toISOString();
    }

    if (t.completedAt) {
      sum.done += 1;
      continue;
    }

    sum.open += 1;
    if (t.assignee) {
      const members = memberCount.get(sid)!;
      const entry = members.get(t.assignee.id) ?? { name: t.assignee.name ?? t.assignee.email, count: 0 };
      entry.count += 1;
      members.set(t.assignee.id, entry);
    }

    if (t.dueDate && t.dueDate < today) {
      sum.late += 1;
      if (!t.phase.isFinal) {
        const phases = lateByPhase.get(sid)!;
        phases.set(t.phase.name, (phases.get(t.phase.name) ?? 0) + 1);
      }
      // Dias de calendário (UTC), não horas: vencer ontem à noite é "1 dia" de atraso.
      const dueDay = new Date(t.dueDate);
      dueDay.setUTCHours(0, 0, 0, 0);
      const daysLate = Math.max(1, Math.round((today.getTime() - dueDay.getTime()) / DAY));
      attention.push({
        taskId: t.id,
        workflowId: t.workflowId,
        title: t.title,
        spaceName: spaceNameById.get(sid) ?? "",
        dueDate: t.dueDate.toISOString(),
        kind: "late",
        daysLate,
      });
    } else if (t.dueDate && t.dueDate < tomorrow) {
      sum.today += 1;
      attention.push({
        taskId: t.id,
        workflowId: t.workflowId,
        title: t.title,
        spaceName: spaceNameById.get(sid) ?? "",
        dueDate: t.dueDate.toISOString(),
        kind: "today",
        daysLate: 0,
      });
    }
  }

  for (const sum of summaries.values()) {
    const total = sum.open + sum.done;
    sum.progress = total === 0 ? 0 : Math.round((sum.done / total) * 100);

    const phases = lateByPhase.get(sum.id)!;
    let best: { name: string; count: number } | null = null;
    for (const [name, count] of phases) if (!best || count > best.count) best = { name, count };
    sum.bottleneck = best ? best.name : null;

    const members = [...memberCount.get(sum.id)!.entries()].sort((a, b) => b[1].count - a[1].count);
    sum.members = members.slice(0, 3).map(([id, m]) => ({ id, name: m.name }));
    sum.extraMembers = Math.max(0, members.length - 3);
  }

  attention.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "late" ? -1 : 1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  const spaceList = [...summaries.values()];
  const open = spaceList.reduce((n, s) => n + s.open, 0);
  const late = spaceList.reduce((n, s) => n + s.late, 0);

  return {
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      spaces: spaces
        .filter((s) => s.workspaceId === w.id)
        .map((s) => summaries.get(s.id)!),
    })),
    totals: {
      spaces: spaceList.length,
      workflows: visibleIds.length,
      open,
      today: spaceList.reduce((n, s) => n + s.today, 0),
      late,
      onTimePct: open === 0 ? null : Math.round(((open - late) / open) * 100),
    },
    attention: attention.slice(0, 6),
  };
}
