"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export type HomeTask = {
  id: string;
  title: string;
  identifier: string | null;
  priority: string | null;
  /** ISO. */
  dueDate: string | null;
  phase: { name: string; color: string | null };
  createdBy: { name: string | null; email: string } | null;
  workflow: { id: string; name: string };
  subtasksDone: number;
  subtasksTotal: number;
};

const TABS = [
  { key: "today", label: "Hoje" },
  { key: "week", label: "Esta semana" },
  { key: "all", label: "Todas" },
] as const;

const PRIORITY: Record<string, { label: string; className: string }> = {
  urgent: { label: "Urgente", className: "bg-red-600 text-white" },
  high: { label: "Alta", className: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200" },
  medium: { label: "Média", className: "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200" },
  low: { label: "Baixa", className: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
};

/** Cor da fase com 12% de opacidade, para o fundo da pílula. */
function tint(hex: string | null): { background: string; color: string } {
  const base = hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#64748b";
  return { background: `${base}1f`, color: base };
}

function initialsOf(name: string | null, email: string): string {
  const source = name?.trim() || email;
  return (
    source
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

/** Fim do dia de hoje e de daqui a 7 dias, no fuso do aparelho. */
function endOfDay(daysFromToday: number): number {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function dueLabel(iso: string | null): { text: string; className: string } {
  if (!iso) return { text: "Sem prazo", className: "text-muted-foreground" };
  const due = new Date(iso);
  const dayLabel = due.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  if (due.getTime() < startOfToday.getTime()) return { text: `Vencida · ${dayLabel}`, className: "font-semibold text-red-600" };
  if (due.getTime() <= endOfDay(0)) return { text: `Hoje · ${dayLabel}`, className: "font-semibold text-amber-700" };
  return { text: dayLabel, className: "text-muted-foreground" };
}

export function MyWorkList({ orgSlug, tasks }: { orgSlug: string; tasks: HomeTask[] }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("today");
  const visible = useMemo(() => {
    if (tab === "all") return tasks;
    const limit = tab === "today" ? endOfDay(0) : endOfDay(7);
    return tasks.filter((t) => t.dueDate !== null && new Date(t.dueDate).getTime() <= limit);
  }, [tab, tasks]);

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Período" className="inline-flex gap-1 rounded-lg bg-muted p-1 text-sm font-medium">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              tab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {tasks.length === 0
            ? "Nenhuma tarefa atribuída a você."
            : tab === "all"
              ? "Nenhuma tarefa aberta."
              : "Nada com prazo neste período."}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {visible.map((t) => {
            const due = dueLabel(t.dueDate);
            const priority = t.priority ? PRIORITY[t.priority] : null;
            return (
              <li key={t.id}>
                <Link
                  href={`/${orgSlug}/workflows/${t.workflow.id}/task/${t.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-muted sm:grid-cols-[minmax(0,1fr)_128px_84px_112px_28px]"
                >
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.phase.color ?? "#94a3b8" }}
                      />
                      <span className="truncate text-sm font-medium">{t.title}</span>
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 pl-4 text-xs text-muted-foreground">
                      {t.identifier && t.identifier !== t.title && <span className="shrink-0 font-mono">{t.identifier}</span>}
                      <span className="truncate">
                        {t.workflow.name} · {t.phase.name}
                      </span>
                      {t.subtasksTotal > 0 && (
                        <span className="shrink-0">
                          · {t.subtasksDone}/{t.subtasksTotal}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="hidden sm:block">
                    <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium" style={tint(t.phase.color)}>
                      {t.phase.name}
                    </span>
                  </span>
                  <span className="hidden sm:block">
                    {priority && (
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${priority.className}`}>
                        {priority.label}
                      </span>
                    )}
                  </span>
                  <span className={`hidden text-xs sm:block ${due.className}`}>{due.text}</span>
                  <span className="text-xs sm:hidden">
                    <span className={due.className}>{due.text}</span>
                  </span>
                  <span className="hidden justify-self-end sm:block">
                    {t.createdBy && (
                      <span
                        title={`Criada por ${t.createdBy.name ?? t.createdBy.email}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary"
                      >
                        {initialsOf(t.createdBy.name, t.createdBy.email)}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
