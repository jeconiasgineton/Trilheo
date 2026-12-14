"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  addDependencyAction,
  getTasksForGanttAction,
  moveTaskDatesAction,
  removeDependencyAction,
} from "@/lib/modules/task/actions";
import { addDays as addKeyDays, utcKeyOf } from "@/lib/modules/task/recurrence";
import {
  deltaDaysFromPixels,
  downstreamOf,
  resizeRange,
  shiftRange,
  type KeyRange,
} from "@/lib/modules/task/gantt-move";
import { TASK_STATUS_LABELS, type TaskStatus } from "@/lib/modules/task";
import { criticalPath } from "@/lib/modules/task/critical-path";
import { TaskDialog, type MemberOption, type TaskDetail } from "./task-dialog";
import type { TaskPhase } from "./task-kanban";

type GanttTask = {
  id: string;
  title: string;
  status: string;
  startDate: string | Date | null;
  dueDate: string | Date | null;
  isMilestone: boolean;
  assignee: { id: string; name: string | null; email: string } | null;
  predecessorOf: { id: string; successorId: string }[];
  successorOf: { id: string; predecessorId: string }[];
};

const SCALES = {
  dia: { label: "Dia", dayWidth: 28 },
  semana: { label: "Semana", dayWidth: 12 },
  mes: { label: "Mês", dayWidth: 4 },
} as const;
type Scale = keyof typeof SCALES;
type GroupBy = "responsavel" | "status" | "nenhum";

const LABEL_COL = 220;
const ROW_HEIGHT = 40;
const BAR_HEIGHT = 22;
const HEADER_HEIGHT = 48;
const CRITICAL_COLOR = "#ea580c";
const ARROW_COLOR = "#94a3b8";
const MILESTONE_COLOR = "#7c3aed";

// Cores de status: paleta de contraste alto; o texto escuro só no cinza claro.
const STATUS_COLORS: Record<string, string> = {
  backlog: "#cbd5e1",
  todo: "#64748b",
  in_progress: "#0284c7",
  review: "#b45309",
  done: "#15803d",
};
const STATUS_TEXT: Record<string, string> = { backlog: "#0f172a" };

type Scheduled = { task: GanttTask; startDay: number; endDay: number };

type Row =
  | { kind: "group"; key: string; label: string; count: number; startDay: number; endDay: number; collapsed: boolean }
  | { kind: "task"; task: GanttTask; startDay: number; endDay: number; critical: boolean };

function toDate(value: string | Date | null): Date | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

function daysBetween(a: Date, b: Date): number {
  const ms = 24 * 60 * 60 * 1000;
  return Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) -
    Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / ms);
}

function addDays(d: Date, n: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
}

function formatShort(d: Date) {
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function statusLabel(status: string) {
  return TASK_STATUS_LABELS[status as TaskStatus] ?? status;
}

function groupBuckets(bars: Scheduled[], groupBy: Exclude<GroupBy, "nenhum">) {
  const map = new Map<string, { key: string; label: string; items: Scheduled[] }>();
  for (const b of bars) {
    const key = groupBy === "responsavel" ? b.task.assignee?.id ?? "_sem" : b.task.status;
    const label =
      groupBy === "responsavel"
        ? b.task.assignee
          ? b.task.assignee.name ?? b.task.assignee.email
          : "Sem responsável"
        : statusLabel(b.task.status);
    if (!map.has(key)) map.set(key, { key, label, items: [] });
    map.get(key)!.items.push(b);
  }
  const groups = [...map.values()];
  if (groupBy === "status") {
    const order = Object.keys(STATUS_COLORS);
    groups.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  } else {
    groups.sort((a, b) => {
      if (a.key === "_sem") return 1;
      if (b.key === "_sem") return -1;
      return a.label.localeCompare(b.label, "pt-BR");
    });
  }
  return groups;
}

export function GanttChart({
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
  const [tasks, setTasks] = useState<GanttTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TaskDetail | null>(null);
  const [newPredecessor, setNewPredecessor] = useState("");
  const [newSuccessor, setNewSuccessor] = useState("");
  const [scale, setScale] = useState<Scale>("dia");
  const [groupBy, setGroupBy] = useState<GroupBy>("responsavel");
  const [showCritical, setShowCritical] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Fase 9: arrastar barras. Só com ponteiro fino; no celular fica só o diálogo.
  const [canDrag, setCanDrag] = useState(false);
  const [drag, setDrag] = useState<{ id: string; mode: "move" | "start" | "end"; startX: number; dx: number } | null>(null);
  const [pendingMove, setPendingMove] = useState<{ id: string; delta: number; successorIds: string[] } | null>(null);
  const [savingMove, setSavingMove] = useState(false);
  const dragSuppressClick = useRef(false);
  useEffect(() => {
    setCanDrag(window.matchMedia("(pointer: fine)").matches);
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const didInitialScroll = useRef(false);

  async function load() {
    const result = await getTasksForGanttAction(workflowId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTasks(result.data as GanttTask[]);
    setError(null);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId]);

  const scheduled = useMemo(
    () => (tasks ?? []).filter((t) => toDate(t.startDate) || toDate(t.dueDate)),
    [tasks],
  );
  const unscheduled = useMemo(
    () => (tasks ?? []).filter((t) => !toDate(t.startDate) && !toDate(t.dueDate)),
    [tasks],
  );

  const { minDate, totalDays, bars } = useMemo(() => {
    if (scheduled.length === 0) {
      return { minDate: new Date(), totalDays: 14, bars: [] as Scheduled[] };
    }
    const dates = scheduled.flatMap((t) => [toDate(t.startDate), toDate(t.dueDate)].filter(Boolean) as Date[]);
    const min = addDays(new Date(Math.min(...dates.map((d) => d.getTime()))), -1);
    const max = addDays(new Date(Math.max(...dates.map((d) => d.getTime()))), 2);
    const total = Math.max(daysBetween(max, min), 7);
    const computed = scheduled.map((t) => {
      const start = toDate(t.startDate) ?? toDate(t.dueDate)!;
      const end = toDate(t.dueDate) ?? toDate(t.startDate)!;
      return { task: t, startDay: daysBetween(start, min), endDay: daysBetween(end, min) + 1 };
    });
    return { minDate: min, totalDays: total, bars: computed };
  }, [scheduled]);

  const { critical, criticalEdges } = useMemo(
    () =>
      criticalPath(
        bars.map((b) => ({ id: b.task.id, startDay: b.startDay, endDay: b.endDay })),
        bars.flatMap((b) => b.task.predecessorOf.map((d) => ({ from: b.task.id, to: d.successorId }))),
      ),
    [bars],
  );

  const dayWidth = SCALES[scale].dayWidth;
  const chartWidth = totalDays * dayWidth;
  const todayDay = daysBetween(new Date(), minDate);
  const showToday = bars.length > 0 && todayDay >= 0 && todayDay < totalDays;

  // Vai até hoje só na primeira vez que o gráfico aparece com dados.
  useEffect(() => {
    if (didInitialScroll.current || !showToday || !scrollRef.current) return;
    didInitialScroll.current = true;
    scrollRef.current.scrollLeft = Math.max(0, LABEL_COL + todayDay * dayWidth - 240);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToday, todayDay]);

  function scrollToToday() {
    if (!scrollRef.current || !showToday) return;
    scrollRef.current.scrollTo({ left: Math.max(0, LABEL_COL + todayDay * dayWidth - 240), behavior: "smooth" });
  }

  // Meses e rótulos de dias/semanas para o cabeçalho.
  const months = useMemo(() => {
    const out: { label: string; start: number; len: number }[] = [];
    for (let i = 0; i < totalDays; i++) {
      const d = addDays(minDate, i);
      const label = capitalize(d.toLocaleDateString("pt-BR", { month: "short", year: "numeric" }));
      const last = out[out.length - 1];
      if (last && last.label === label) last.len++;
      else out.push({ label, start: i, len: 1 });
    }
    return out;
  }, [minDate, totalDays]);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    const groups =
      groupBy === "nenhum"
        ? [{ key: "all", label: "", items: bars }]
        : groupBuckets(bars, groupBy).map((g) => ({ ...g, key: `${groupBy}:${g.key}` }));
    for (const g of groups) {
      if (groupBy !== "nenhum") {
        const isCollapsed = collapsed.has(g.key);
        out.push({
          kind: "group",
          key: g.key,
          label: g.label,
          count: g.items.length,
          startDay: Math.min(...g.items.map((i) => i.startDay)),
          endDay: Math.max(...g.items.map((i) => i.endDay)),
          collapsed: isCollapsed,
        });
        if (isCollapsed) continue;
      }
      for (const b of g.items) {
        out.push({
          kind: "task",
          task: b.task,
          startDay: b.startDay,
          endDay: b.endDay,
          critical: showCritical && critical.has(b.task.id),
        });
      }
    }
    return out;
  }, [bars, groupBy, collapsed, critical, showCritical]);

  const bodyHeight = rows.length * ROW_HEIGHT;
  const taskRowIndex = new Map<string, number>();
  const barById = new Map<string, Scheduled>();
  rows.forEach((r, i) => {
    if (r.kind === "task") taskRowIndex.set(r.task.id, i);
  });
  for (const b of bars) barById.set(b.task.id, b);

  function toggleGroup(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleAddDependency() {
    if (!newPredecessor || !newSuccessor || newPredecessor === newSuccessor) return;
    const result = await addDependencyAction({ predecessorId: newPredecessor, successorId: newSuccessor });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setNewPredecessor("");
    setNewSuccessor("");
    load();
  }

  async function handleRemoveDependency(id: string) {
    const result = await removeDependencyAction({ id });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    load();
  }

  function openEdit(t: GanttTask) {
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

  // ── Arrastar barras (fase 9) ─────────────────────────────────────────
  function keysOf(t: GanttTask): KeyRange | null {
    const s = toDate(t.startDate);
    const e = toDate(t.dueDate);
    if (!s && !e) return null;
    return { startKey: utcKeyOf(s ?? e!), endKey: utcKeyOf(e ?? s!) };
  }

  function movePayload(t: GanttTask, range: KeyRange) {
    return {
      id: t.id,
      startDate: t.startDate ? `${range.startKey}T00:00:00.000Z` : null,
      dueDate: t.dueDate ? `${range.endKey}T00:00:00.000Z` : null,
    };
  }

  function allEdges() {
    return (tasks ?? []).flatMap((t) => t.predecessorOf.map((d) => ({ from: t.id, to: d.successorId })));
  }

  async function commitMoves(moves: ReturnType<typeof movePayload>[]) {
    setSavingMove(true);
    const result = await moveTaskDatesAction({ moves });
    setSavingMove(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // Recarrega: o caminho crítico é recalculado a partir das datas novas.
    await load();
  }

  function startDrag(e: ReactPointerEvent<HTMLButtonElement>, t: GanttTask) {
    if (!canEdit || !canDrag || e.button !== 0 || !keysOf(t)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const bothDates = !!t.startDate && !!t.dueDate;
    let mode: "move" | "start" | "end" = "move";
    if (!t.isMilestone && bothDates) {
      if (x <= 6) mode = "start";
      else if (x >= rect.width - 6) mode = "end";
    }
    dragSuppressClick.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: t.id, mode, startX: e.clientX, dx: 0 });
  }

  function moveDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    setDrag((d) => (d ? { ...d, dx: e.clientX - d.startX } : d));
  }

  function endDrag(t: GanttTask) {
    if (!drag || drag.id !== t.id) return;
    const d = drag;
    setDrag(null);
    if (Math.abs(d.dx) >= 3) dragSuppressClick.current = true;
    const delta = deltaDaysFromPixels(d.dx, dayWidth);
    if (delta === 0) return;
    const range = keysOf(t);
    if (!range) return;

    if (d.mode === "move") {
      const successorIds = downstreamOf(t.id, allEdges()).filter((id) => {
        const s = (tasks ?? []).find((x) => x.id === id);
        return s && keysOf(s);
      });
      if (successorIds.length > 0) {
        // Nunca move sucessoras em silêncio: pergunta antes.
        setPendingMove({ id: t.id, delta, successorIds });
        return;
      }
      commitMoves([movePayload(t, shiftRange(range, delta))]);
      return;
    }
    commitMoves([movePayload(t, resizeRange(range, d.mode, delta))]);
  }

  function confirmMove(withSuccessors: boolean) {
    if (!pendingMove) return;
    const ids = withSuccessors ? [pendingMove.id, ...pendingMove.successorIds] : [pendingMove.id];
    const moves = ids.flatMap((id) => {
      const task = (tasks ?? []).find((x) => x.id === id);
      const range = task ? keysOf(task) : null;
      return task && range ? [movePayload(task, shiftRange(range, pendingMove.delta))] : [];
    });
    setPendingMove(null);
    commitMoves(moves);
  }

  if (!tasks) {
    return <p className="text-sm text-muted-foreground">Carregando Gantt...</p>;
  }

  const dependencyEdges = tasks.flatMap((t) =>
    t.predecessorOf
      .filter((d) => taskRowIndex.has(t.id) && taskRowIndex.has(d.successorId))
      .map((d) => ({ id: d.id, from: t.id, to: d.successorId })),
  );

  // Cabeçalho de dias: rótulo em cada dia (escala Dia), na segunda-feira (Semana), ou nenhum (Mês).
  const dayLabels: { key: number; left: number; width: number; text: string; weekend: boolean }[] = [];
  for (let i = 0; i < totalDays; i++) {
    const d = addDays(minDate, i);
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    if (scale === "dia") {
      dayLabels.push({ key: i, left: i * dayWidth, width: dayWidth, text: String(d.getDate()), weekend });
    } else if (scale === "semana" && d.getDay() === 1) {
      dayLabels.push({ key: i, left: i * dayWidth, width: dayWidth * 7, text: formatShort(d), weekend });
    }
  }

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {bars.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Nenhuma task com data de início ou fim ainda. Defina datas no editar da task para vê-las aqui.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {/* Barra de ferramentas */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Escala do tempo" className="inline-flex overflow-hidden rounded-md border border-input text-xs">
                {(Object.keys(SCALES) as Scale[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={scale === s}
                    onClick={() => setScale(s)}
                    className={`px-2.5 py-1 ${scale === s ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                  >
                    {SCALES[s].label}
                  </button>
                ))}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={scrollToToday} disabled={!showToday}>
                Hoje
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">Agrupar por</span>
                <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} className="w-auto text-xs">
                  <option value="responsavel">Responsável</option>
                  <option value="status">Status</option>
                  <option value="nenhum">Nenhum</option>
                </Select>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={showCritical} onChange={(e) => setShowCritical(e.target.checked)} />
                Caminho crítico
              </label>
            </div>
          </div>

          {/* Área rolável: a coluna de tarefas fica fixa ao rolar na horizontal */}
          <div ref={scrollRef} className="overflow-x-auto">
            <div className="relative" style={{ width: LABEL_COL + chartWidth }}>
              {/* Cabeçalho: meses em cima, dias ou semanas embaixo */}
              <div className="flex border-b border-border text-[11px] text-muted-foreground" style={{ height: HEADER_HEIGHT }}>
                <div className="sticky left-0 z-20 flex w-[220px] shrink-0 items-end bg-card px-3 pb-1.5 text-xs font-medium text-foreground">
                  Tarefa
                </div>
                <div className="relative" style={{ width: chartWidth, height: HEADER_HEIGHT }}>
                  {months.map((m) => (
                    <div
                      key={`${m.label}-${m.start}`}
                      className="absolute top-0 flex h-5 items-center border-l border-border px-1.5 font-medium text-foreground"
                      style={{ left: m.start * dayWidth, width: m.len * dayWidth }}
                    >
                      <span className="truncate">{m.label}</span>
                    </div>
                  ))}
                  {dayLabels.map((l) => (
                    <div
                      key={l.key}
                      className={`absolute top-6 flex h-4 items-center justify-center text-[10px] ${l.weekend ? "text-muted-foreground/70" : ""}`}
                      style={{ left: l.left, width: l.width }}
                    >
                      {l.text}
                    </div>
                  ))}
                  {showToday && (
                    <div
                      className="absolute top-0 z-10 rounded-b bg-primary px-1 text-[10px] font-medium leading-5 text-primary-foreground"
                      style={{ left: todayDay * dayWidth, transform: "translateX(-50%)" }}
                    >
                      Hoje
                    </div>
                  )}
                </div>
              </div>

              {/* Corpo: fundo (fins de semana, meses, hoje) atrás das linhas */}
              <div className="relative" style={{ height: bodyHeight }}>
                <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left: LABEL_COL }} aria-hidden>
                  {scale === "dia" &&
                    dayLabels
                      .filter((l) => l.weekend)
                      .map((l) => (
                        <div key={`we-${l.key}`} className="absolute inset-y-0 bg-muted/50" style={{ left: l.left, width: dayWidth }} />
                      ))}
                  {months.slice(1).map((m) => (
                    <div key={`mo-${m.start}`} className="absolute inset-y-0 border-l border-border" style={{ left: m.start * dayWidth }} />
                  ))}
                  {showToday && (
                    <div className="absolute inset-y-0 w-px bg-primary" style={{ left: todayDay * dayWidth }} />
                  )}
                </div>

                {/* Linhas */}
                {rows.map((row) =>
                  row.kind === "group" ? (
                    <div key={row.key} className="flex border-b border-border" style={{ height: ROW_HEIGHT }}>
                      <div className="sticky left-0 z-10 flex w-[220px] shrink-0 items-center bg-muted px-2">
                        <button
                          type="button"
                          aria-expanded={!row.collapsed}
                          onClick={() => toggleGroup(row.key)}
                          className="flex min-w-0 items-center gap-1.5 text-left text-xs font-semibold hover:text-primary"
                        >
                          <span aria-hidden className={`inline-block transition-transform ${row.collapsed ? "-rotate-90" : ""}`}>
                            ▾
                          </span>
                          <span className="truncate">{row.label}</span>
                          <span className="shrink-0 font-normal text-muted-foreground">{row.count}</span>
                        </button>
                      </div>
                      <div className="relative bg-muted/40" style={{ width: chartWidth }}>
                        <div
                          className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted-foreground/40"
                          style={{ left: row.startDay * dayWidth, width: Math.max((row.endDay - row.startDay) * dayWidth, 6) }}
                          title="Período do grupo"
                        />
                      </div>
                    </div>
                  ) : (
                    <div key={row.task.id} className="flex border-b border-border/60 last:border-0" style={{ height: ROW_HEIGHT }}>
                      <div className="sticky left-0 z-10 flex w-[220px] shrink-0 items-center gap-2 bg-card px-3 text-xs">
                        {row.task.isMilestone && (
                          <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rotate-45 rounded-[2px]" style={{ backgroundColor: MILESTONE_COLOR }} />
                        )}
                        <span className="truncate">{row.task.title}</span>
                      </div>
                      <div className="relative" style={{ width: chartWidth, height: ROW_HEIGHT }}>
                        {row.task.isMilestone ? (
                          <button
                            type="button"
                            aria-label={`Marco: ${row.task.title}`}
                            onClick={() => {
                              if (dragSuppressClick.current) return;
                              openEdit(row.task);
                            }}
                            onPointerDown={(e) => startDrag(e, row.task)}
                            onPointerMove={moveDrag}
                            onPointerUp={() => endDrag(row.task)}
                            onPointerCancel={() => endDrag(row.task)}
                            onMouseEnter={() => setHoveredId(row.task.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onFocus={() => setHoveredId(row.task.id)}
                            onBlur={() => setHoveredId(null)}
                            className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 rounded-[2px] shadow-sm transition-transform hover:shadow-raised"
                            style={{
                              left: row.startDay * dayWidth - 7 + (drag?.id === row.task.id ? Math.round(drag.dx / dayWidth) * dayWidth : 0),
                              backgroundColor: MILESTONE_COLOR,
                              boxShadow: row.critical ? `0 0 0 2px ${CRITICAL_COLOR}` : undefined,
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            aria-label={`${row.task.title}: ${statusLabel(row.task.status)}`}
                            onClick={() => {
                              if (dragSuppressClick.current) {
                                dragSuppressClick.current = false;
                                return;
                              }
                              openEdit(row.task);
                            }}
                            onPointerDown={(e) => startDrag(e, row.task)}
                            onPointerMove={moveDrag}
                            onPointerUp={() => endDrag(row.task)}
                            onPointerCancel={() => endDrag(row.task)}
                            onMouseEnter={() => setHoveredId(row.task.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onFocus={() => setHoveredId(row.task.id)}
                            onBlur={() => setHoveredId(null)}
                            className="absolute top-1/2 flex -translate-y-1/2 items-center overflow-hidden rounded-md px-1.5 text-[10px] font-medium leading-none shadow-sm transition-shadow hover:shadow-md"
                            style={{
                              ...(() => {
                                const off = drag?.id === row.task.id ? Math.round(drag.dx / dayWidth) * dayWidth : 0;
                                const mode = drag?.id === row.task.id ? drag.mode : "move";
                                const base = Math.max((row.endDay - row.startDay) * dayWidth, 6);
                                return {
                                  left: row.startDay * dayWidth + (mode === "end" ? 0 : off),
                                  width: Math.max(base + (mode === "move" ? 0 : mode === "start" ? -off : off), 6),
                                };
                              })(),
                              height: BAR_HEIGHT,
                              backgroundColor: `color-mix(in srgb, ${STATUS_COLORS[row.task.status] ?? "#94a3b8"} 82%, hsl(var(--gantt-shade)))`,
                              color: STATUS_TEXT[row.task.status] ?? "#ffffff",
                              boxShadow: row.critical ? `0 0 0 2px ${CRITICAL_COLOR}` : undefined,
                            }}
                          >
                            <span className="truncate">
                              {Math.max((row.endDay - row.startDay) * dayWidth, 6) > 70 ? statusLabel(row.task.status) : ""}
                            </span>
                            {canEdit && canDrag && !row.task.isMilestone && row.task.startDate && row.task.dueDate && (
                              <>
                                <span aria-hidden className="absolute left-0 top-0 h-full w-1.5 cursor-ew-resize rounded-l-md bg-black/15" />
                                <span aria-hidden className="absolute right-0 top-0 h-full w-1.5 cursor-ew-resize rounded-r-md bg-black/15" />
                              </>
                            )}
                          </button>
                        )}

                        {hoveredId === row.task.id && (
                          <div
                            role="tooltip"
                            className="pointer-events-none absolute z-30 w-56 rounded-md border border-border bg-card p-2.5 text-xs text-card-foreground shadow-lg"
                            style={{ left: Math.min(row.startDay * dayWidth, Math.max(0, chartWidth - 230)), top: ROW_HEIGHT - 4 }}
                          >
                            <p className="font-semibold">{row.task.title}</p>
                            <p className="mt-1 text-muted-foreground">
                              {toDate(row.task.startDate) ? formatShort(toDate(row.task.startDate)!) : "—"}
                              {" → "}
                              {toDate(row.task.dueDate) ? formatShort(toDate(row.task.dueDate)!) : "—"}
                            </p>
                            <p className="text-muted-foreground">
                              {statusLabel(row.task.status)}
                              {row.task.assignee ? ` · ${row.task.assignee.name ?? row.task.assignee.email}` : " · Sem responsável"}
                            </p>
                            {row.critical && (
                              <p className="mt-1 font-medium !text-warning" style={{ color: CRITICAL_COLOR }}>
                                No caminho crítico
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                )}

                {/* Setas de dependência: ortogonais, pelo espaço entre as barras */}
                <svg
                  className="pointer-events-none absolute top-0"
                  style={{ left: LABEL_COL }}
                  width={chartWidth}
                  height={bodyHeight}
                  aria-hidden
                >
                  <defs>
                    <marker id="gantt-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={ARROW_COLOR} />
                    </marker>
                    <marker id="gantt-arrow-critical" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={CRITICAL_COLOR} />
                    </marker>
                  </defs>
                  {dependencyEdges.map((edge) => {
                    const from = barById.get(edge.from);
                    const to = barById.get(edge.to);
                    const fromIdx = taskRowIndex.get(edge.from);
                    const toIdx = taskRowIndex.get(edge.to);
                    if (!from || !to || fromIdx === undefined || toIdx === undefined) return null;
                    const isCritical = showCritical && criticalEdges.has(`${edge.from}->${edge.to}`);
                    const x1 = from.endDay * dayWidth;
                    const y1 = fromIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
                    // A ponta para na borda da barra seguinte (sem cobrir o rótulo).
                    const x2 = to.startDay * dayWidth - 5;
                    const y2 = toIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
                    const xm = x2 - x1 >= 16 ? (x1 + x2) / 2 : x1 + 8;
                    return (
                      <path
                        key={edge.id}
                        d={`M ${x1} ${y1} H ${xm} V ${y2} H ${x2}`}
                        fill="none"
                        stroke={isCritical ? CRITICAL_COLOR : ARROW_COLOR}
                        strokeWidth={isCritical ? 2 : 1.5}
                        markerEnd={isCritical ? "url(#gantt-arrow-critical)" : "url(#gantt-arrow)"}
                      />
                    );
                  })}
                </svg>
              </div>
            </div>
          </div>

          {/* Legenda */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            {Object.entries(STATUS_COLORS).map(([k, c]) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className="h-2.5 w-4 rounded-sm" style={{ backgroundColor: c }} />
                {statusLabel(k)}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rotate-45 rounded-[2px]" style={{ backgroundColor: MILESTONE_COLOR }} />
              Marco
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-4 rounded-sm" style={{ boxShadow: `0 0 0 2px ${CRITICAL_COLOR}` }} />
              Caminho crítico
            </span>
            {showToday && (
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-px bg-primary" />
                Hoje
              </span>
            )}
          </div>
        </div>
      )}

      {pendingMove && (
        <div
          role="alertdialog"
          aria-labelledby="gantt-move-title"
          className="space-y-2 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-50"
        >
          <p id="gantt-move-title" className="font-medium">
            Mover &quot;{(tasks ?? []).find((t) => t.id === pendingMove.id)?.title}&quot;{" "}
            {pendingMove.delta > 0
              ? `${pendingMove.delta} dia(s) para frente`
              : `${-pendingMove.delta} dia(s) para trás`}
            ?
          </p>
          <p className="text-xs">
            Esta tarefa tem {pendingMove.successorIds.length} tarefa(s) sucessora(s). Quer movê-las junto, no mesmo intervalo?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => confirmMove(true)} disabled={savingMove}>
              Mover com as sucessoras
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => confirmMove(false)} disabled={savingMove}>
              Mover só esta
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPendingMove(null)} disabled={savingMove}>
              Cancelar
            </Button>
          </div>
        </div>
      )}

      {canEdit && !canDrag && (
        <p className="text-xs text-muted-foreground">No celular, altere as datas pelo diálogo da tarefa.</p>
      )}

      {unscheduled.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Sem datas (não aparecem na linha do tempo)</p>
          <ul className="flex flex-wrap gap-2">
            {unscheduled.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="rounded-md border border-dashed border-border px-2 py-1 text-xs hover:border-primary/40"
                  onClick={() => openEdit(t)}
                >
                  {t.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canEdit && tasks.length > 1 && (
        <div className="rounded-md border border-border bg-card p-3">
          <p className="mb-2 text-xs font-medium">Adicionar dependência</p>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={newPredecessor} onChange={(e) => setNewPredecessor(e.target.value)} className="w-auto text-xs">
              <option value="">Predecessora</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
            <span className="text-xs text-muted-foreground">precisa terminar antes de</span>
            <Select value={newSuccessor} onChange={(e) => setNewSuccessor(e.target.value)} className="w-auto text-xs">
              <option value="">Sucessora</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
            <Button type="button" size="sm" onClick={handleAddDependency} disabled={!newPredecessor || !newSuccessor}>
              Adicionar
            </Button>
          </div>

          {dependencyEdges.length > 0 && (
            <ul className="mt-3 space-y-1">
              {tasks.flatMap((t) =>
                t.predecessorOf.map((d) => {
                  const successor = tasks.find((x) => x.id === d.successorId);
                  if (!successor) return null;
                  return (
                    <li key={d.id} className="flex items-center justify-between text-xs">
                      <span>
                        {t.title} → {successor.title}
                      </span>
                      <button
                        type="button"
                        className="text-destructive hover:underline"
                        onClick={() => handleRemoveDependency(d.id)}
                      >
                        Remover
                      </button>
                    </li>
                  );
                }),
              )}
            </ul>
          )}
        </div>
      )}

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
