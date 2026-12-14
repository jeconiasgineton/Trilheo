"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { TASK_STATUS_LABELS } from "@/lib/modules/task";
import { getTasksForGanttAction } from "@/lib/modules/task/actions";
import {
  addDaysToKey,
  buildDayIndex,
  dayKey,
  monthGrid,
  monthOf,
  shiftMonthKey,
  taskDayRange,
  weekKeys,
} from "@/lib/modules/task/calendar";
import { TaskDialog, type MemberOption, type TaskDetail } from "./task-dialog";
import type { TaskPhase } from "./task-kanban";

type CalendarTask = {
  id: string;
  title: string;
  status: string;
  startDate: string | Date | null;
  dueDate: string | Date | null;
  isMilestone: boolean;
  assignee: { id: string; name: string | null; email: string } | null;
};

type View = "mes" | "semana";

// Mesma paleta de status do Gantt, para as duas visões conversarem visualmente.
const STATUS_DOT: Record<string, string> = {
  backlog: "#cbd5e1",
  todo: "#64748b",
  in_progress: "#0284c7",
  review: "#b45309",
  done: "#15803d",
};
const MILESTONE_COLOR = "#7c3aed";
const MAX_CHIPS_PER_DAY = 3;
const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/** Primeira letra maiúscula, sem `capitalize` do CSS (que deixa "De" maiúsculo no meio do texto). */
function capFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function monthLabel(key: string): string {
  const { year, month } = monthOf(key);
  return capFirst(new Date(year, month - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }));
}

function dayLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return capFirst(
    new Date(y, m - 1, d).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }),
  );
}

function dayNumber(key: string): number {
  return Number(key.split("-")[2]);
}

export function CalendarChart({
  orgSlug,
  spaceId,
  workflowId,
  members,
  phases,
  canAssign,
  canEdit,
}: {
  orgSlug: string;
  spaceId: string;
  workflowId: string;
  members: MemberOption[];
  phases: TaskPhase[];
  canAssign: boolean;
  canEdit: boolean;
}) {
  const [tasks, setTasks] = useState<CalendarTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("mes");
  const [anchor, setAnchor] = useState<string>(() => dayKey(new Date()));
  const [editing, setEditing] = useState<TaskDetail | null>(null);
  const today = dayKey(new Date());

  async function load() {
    const result = await getTasksForGanttAction(workflowId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTasks(result.data as CalendarTask[]);
    setError(null);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId]);

  // Mobile começa na visão semanal; desktop na mensal. Só ajusta uma vez, depois do mount.
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
      setView("semana");
    }
  }, []);

  const unscheduled = useMemo(
    () => (tasks ?? []).filter((t) => !taskDayRange(t)),
    [tasks],
  );

  // Janela de dias visível e a grade correspondente à visão escolhida.
  const grid = useMemo(() => {
    if (view === "mes") {
      const { year, month } = monthOf(anchor);
      const weeks = monthGrid(year, month);
      return { weeks, from: weeks[0][0], to: weeks[weeks.length - 1][6] };
    }
    const days = weekKeys(anchor);
    return { weeks: [days], from: days[0], to: days[6] };
  }, [view, anchor]);

  const index = useMemo(
    () => buildDayIndex(tasks ?? [], grid.from, grid.to),
    [tasks, grid],
  );

  function shift(delta: number) {
    setAnchor(view === "mes" ? shiftMonthKey(anchor, delta) : addDaysToKey(anchor, delta * 7));
  }

  function openEdit(t: CalendarTask) {
    if (!canEdit) return;
    setEditing({
      id: t.id,
      title: t.title,
      description: null,
      status: t.status,
      priority: null,
      assigneeId: t.assignee?.id ?? null,
      startDate: t.startDate,
      dueDate: t.dueDate,
      isMilestone: t.isMilestone,
    });
  }

  if (error) {
    return (
      <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (!tasks) {
    return <p className="text-sm text-muted-foreground">Carregando calendário...</p>;
  }

  const label = view === "mes" ? monthLabel(anchor) : `${dayLabel(grid.from)} a ${dayLabel(grid.to)}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => shift(-1)} aria-label="Anterior">
            ‹
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAnchor(today)}>
            Hoje
          </Button>
          <Button variant="outline" size="sm" onClick={() => shift(1)} aria-label="Próximo">
            ›
          </Button>
          <h2 className="ml-2 text-sm font-semibold">{label}</h2>
        </div>
        <div className="flex rounded-md border border-border bg-card p-0.5">
          {(["mes", "semana"] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={`rounded px-3 py-1 text-sm ${view === v ? "bg-muted font-medium" : "text-muted-foreground"}`}
              onClick={() => setView(v)}
            >
              {v === "mes" ? "Mês" : "Semana"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <div className="min-w-0">
          {view === "mes" ? (
            <div className="overflow-x-auto">
              <div className="min-w-[640px] overflow-hidden rounded-md border border-border bg-card shadow-sm">
                <div className="grid grid-cols-7 border-b border-border bg-muted/50 text-center text-xs uppercase text-muted-foreground">
                  {WEEKDAYS.map((w) => (
                    <div key={w} className="py-2">
                      {w}
                    </div>
                  ))}
                </div>
                {grid.weeks.map((week) => (
                  <div key={week[0]} className="grid grid-cols-7">
                    {week.map((key) => {
                      const entries = index.get(key) ?? [];
                      const inMonth = monthOf(key).month === monthOf(anchor).month;
                      const isToday = key === today;
                      return (
                        <div
                          key={key}
                          className={`min-h-28 border-b border-r border-border p-1.5 ${inMonth ? "" : "bg-muted/30 text-muted-foreground"}`}
                        >
                          <div
                            className={`mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs ${isToday ? "bg-primary font-semibold text-primary-foreground" : ""}`}
                          >
                            {dayNumber(key)}
                          </div>
                          <ul className="space-y-1">
                            {entries.slice(0, MAX_CHIPS_PER_DAY).map((e) => (
                              <li key={`${e.task.id}-${key}`}>
                                <Chip entry={e} canEdit={canEdit} onOpen={openEdit} />
                              </li>
                            ))}
                          </ul>
                          {entries.length > MAX_CHIPS_PER_DAY && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              +{entries.length - MAX_CHIPS_PER_DAY} mais
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <ol className="divide-y divide-border rounded-md border border-border bg-card shadow-sm">
              {weekKeys(anchor).map((key) => {
                const entries = index.get(key) ?? [];
                return (
                  <li key={key} className="grid gap-2 p-3 sm:grid-cols-[9rem_1fr]">
                    <div className={`text-sm font-medium ${key === today ? "text-primary" : ""}`}>
                      {dayLabel(key)}
                    </div>
                    {entries.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Sem prazos</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {entries.map((e) => (
                          <li key={e.task.id}>
                            <Chip entry={e} canEdit={canEdit} onOpen={openEdit} wide />
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <aside className="rounded-md border border-border bg-card p-3 shadow-sm">
          <h3 className="text-sm font-semibold">Sem data</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            Tarefas sem início nem prazo não aparecem no calendário.
          </p>
          {unscheduled.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todas as tarefas têm data.</p>
          ) : (
            <ul className="space-y-1.5">
              {unscheduled.map((t) => (
                <li key={t.id}>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => openEdit(t)}
                      className="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted"
                    >
                      {t.title}
                    </button>
                  ) : (
                    <span className="block truncate px-2 py-1 text-sm">{t.title}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {editing && (
        <TaskDialog
          phases={phases}
          orgSlug={orgSlug}
          spaceId={spaceId}
          workflowId={workflowId}
          task={editing}
          members={members}
          canAssign={canAssign}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function Chip({
  entry,
  canEdit,
  onOpen,
  wide = false,
}: {
  entry: { task: CalendarTask; milestone: boolean; startsHere: boolean; endsHere: boolean };
  canEdit: boolean;
  onOpen: (t: CalendarTask) => void;
  wide?: boolean;
}) {
  const { task, milestone } = entry;
  const dot = milestone ? MILESTONE_COLOR : STATUS_DOT[task.status] ?? "#94a3b8";
  const content = (
    <>
      <span
        aria-hidden
        className="mr-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: dot, transform: milestone ? "rotate(45deg)" : undefined }}
      />
      <span className={wide ? "" : "truncate"}>{task.title}</span>
      {wide && (
        <span className="ml-2 text-xs text-muted-foreground">
          {TASK_STATUS_LABELS[task.status as keyof typeof TASK_STATUS_LABELS] ?? task.status}
        </span>
      )}
    </>
  );
  const base = `flex w-full items-center rounded px-1.5 py-0.5 text-left text-xs ${wide ? "text-sm" : ""}`;
  if (!canEdit) return <span className={`${base} min-w-0`}>{content}</span>;
  return (
    <button
      type="button"
      onClick={() => onOpen(task)}
      className={`${base} min-w-0 transition-colors duration-fast hover:bg-accent focus-visible:bg-accent`}
      title={`${task.title}${milestone ? " (marco)" : ""}`}
    >
      {content}
    </button>
  );
}
