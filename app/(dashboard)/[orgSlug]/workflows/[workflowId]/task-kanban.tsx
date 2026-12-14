"use client";

import { PhaseBoard, type BoardColumn } from "@/components/shared/phase-board";
import {
  TASK_PRIORITY_LABELS,
  type TaskPriority,
} from "@/lib/modules/task";

export type TaskItem = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  phaseId: string;
  priority: string | null;
  assigneeId: string | null;
  assignee: { id: string; name: string | null; email: string } | null;
  _count?: { subtasks: number };
};

export type TaskPhase = { id: string; name: string; color: string | null; itemCount: number; isFinal: boolean };

const PRIORITY_STYLES: Record<string, string> = {
  low: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  medium: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  high: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  urgent: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
};

export function PriorityBadge({ priority }: { priority: string | null }) {
  if (!priority) return null;
  const label = TASK_PRIORITY_LABELS[priority as TaskPriority] ?? priority;
  const styles = PRIORITY_STYLES[priority] ?? "bg-muted text-muted-foreground";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${styles}`}>
      {label}
    </span>
  );
}

function initialsOf(name: string | null, email: string) {
  const base = name?.trim() || email;
  const parts = base.split(/[\s@]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function TaskCardContent({ task }: { task: TaskItem }) {
  return (
    <>
      <p className="text-sm font-medium leading-snug">{task.title}</p>
      {task.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <PriorityBadge priority={task.priority} />
        {task._count && task._count.subtasks > 0 && (
          <span className="text-[11px] text-muted-foreground">{task._count.subtasks} subtarefa(s)</span>
        )}
      </div>
      {task.assignee && (
        <div className="mt-2.5 flex items-center gap-2 border-t border-border/60 pt-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
            {initialsOf(task.assignee.name, task.assignee.email)}
          </span>
          <span className="truncate text-xs text-muted-foreground">{task.assignee.name ?? task.assignee.email}</span>
        </div>
      )}
    </>
  );
}

/** Quadro de tarefas por fase da lista. Cada coluna é uma fase do pipeline da lista. */
export function TaskKanban({
  tasks,
  phases,
  onMove,
  onEdit,
}: {
  tasks: TaskItem[];
  phases: TaskPhase[];
  onMove: (taskId: string, phaseId: string) => void;
  onEdit: (task: TaskItem) => void;
}) {
  const columns: BoardColumn[] = phases.map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const items = tasks.map((t) => ({ ...t, columnId: t.phaseId }));
  return (
    <PhaseBoard
      columns={columns}
      items={items}
      renderCard={(t) => <TaskCardContent task={t} />}
      onMove={onMove}
      onOpen={(t) => onEdit(t)}
      emptyText="Solte tarefas aqui"
    />
  );
}
