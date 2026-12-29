"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { can, type Role } from "@/lib/modules/permissions";
import {
  createSpaceAction,
  createWorkspaceAction,
  reorderSpacesAction,
} from "@/lib/modules/workspace/actions";

type Filter = "today" | "late" | "ontime";

export type OverviewViewModel = {
  workspaces: Array<{
    id: string;
    name: string;
    late: number;
    spaces: Array<
      OverviewSpaceView & {
        lastUpdateLabel: string;
      }
    >;
  }>;
  totals: { spaces: number; workflows: number; open: number; today: number; late: number; onTimePct: number | null };
  attention: Array<{ taskId: string; title: string; spaceName: string; href: string; kind: "late" | "today"; dueLabel: string }>;
};

type OverviewSpaceView = {
  id: string;
  name: string;
  workflowCount: number;
  open: number;
  done: number;
  late: number;
  today: number;
  progress: number;
  bottleneck: string | null;
  members: Array<{ id: string; name: string }>;
  extraMembers: number;
};

/** Cores de identificação (tile e avatar), escolhidas pelo id, sem depender de cor salva. */
const PALETTE = [
  "bg-teal-100 text-teal-800",
  "bg-blue-100 text-blue-800",
  "bg-amber-100 text-amber-800",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
] as const;

function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function matches(filter: Filter | null, s: { today: number; late: number }): boolean | null {
  if (filter === null) return null;
  if (filter === "today") return s.today > 0;
  if (filter === "late") return s.late > 0;
  return s.late === 0;
}

const FILTER_TEXT: Record<Filter, string> = {
  today: "Mostrando espaços com tarefas para hoje",
  late: "Mostrando espaços com tarefas atrasadas",
  ontime: "Mostrando espaços sem atrasos",
};

export function WorkspaceOverviewClient({
  orgSlug,
  role,
  model,
  canCreateWorkspace,
  canCreateSpace,
}: {
  orgSlug: string;
  role: Role;
  model: OverviewViewModel;
  canCreateWorkspace: boolean;
  canCreateSpace: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const { totals } = model;
  // Um workspace por vez, como no protótipo. Sem escolha (ou se o escolhido sumiu), usa o primeiro.
  const current = model.workspaces.find((w) => w.id === workspaceId) ?? model.workspaces[0] ?? null;

  function report(result: { ok: true; data: unknown } | { ok: false; error: string }) {
    if (!result.ok) setError(result.error);
    else {
      setError(null);
      router.refresh();
    }
  }

  function toggle(f: Filter) {
    setFilter((current) => (current === f ? null : f));
  }

  return (
    <div className="trilheo-page mx-auto max-w-6xl space-y-6">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="trilheo-heading text-3xl font-bold tracking-tight">Workspace</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {totals.spaces} {totals.spaces === 1 ? "espaço" : "espaços"} · {totals.workflows}{" "}
            {totals.workflows === 1 ? "workflow" : "workflows"} · {totals.open}{" "}
            {totals.open === 1 ? "tarefa aberta" : "tarefas abertas"}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link href={`/${orgSlug}/workspace/workload`}>
            <Button variant="outline">Carga de trabalho</Button>
          </Link>
          {canCreateWorkspace && (
            <NewWorkspace onCreate={async (name) => report(await createWorkspaceAction({ name }))} />
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section aria-label="Indicadores do dia" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiButton
          label="Tarefas de hoje"
          value={String(totals.today)}
          note="vencem hoje"
          tone="text-primary"
          selected={filter === "today"}
          onClick={() => toggle("today")}
        />
        <KpiButton
          label="Atrasadas"
          value={String(totals.late)}
          note="fora do prazo"
          tone="text-destructive"
          selected={filter === "late"}
          onClick={() => toggle("late")}
        />
        <KpiButton
          label="Fluxo no prazo"
          value={totals.onTimePct === null ? "—" : `${totals.onTimePct}%`}
          note="das tarefas abertas"
          tone="text-emerald-700 dark:text-emerald-300"
          selected={filter === "ontime"}
          onClick={() => toggle("ontime")}
        />
      </section>

      {filter && (
        <div role="status" className="flex items-center gap-3 rounded-md border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary">
          <span>{FILTER_TEXT[filter]}</span>
          <button type="button" className="ml-auto px-2 py-1 font-semibold" onClick={() => setFilter(null)}>
            Limpar filtro
          </button>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          {current && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold",
                  colorFor(current.id),
                )}
                aria-hidden="true"
              >
                {initialsOf(current.name)}
              </span>
              <label className="sr-only" htmlFor="workspace-switch">
                Workspace
              </label>
              <select
                id="workspace-switch"
                value={current.id}
                onChange={(e) => setWorkspaceId(e.target.value)}
                className="h-10 min-w-0 max-w-xs flex-1 rounded-lg border border-input bg-card px-3 text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {model.workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {current && (
            <WorkspaceSection
              key={current.id}
              orgSlug={orgSlug}
              workspace={current}
              filter={filter}
              canCreateSpace={canCreateSpace}
              onCreateSpace={async (name) => report(await createSpaceAction({ workspaceId: current.id, name }))}
              onReorder={async (orderedIds) => report(await reorderSpacesAction({ parentId: current.id, orderedIds }))}
            />
          )}
          {model.workspaces.length === 0 && (
            <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              Nenhum workspace ainda.
            </p>
          )}
        </div>

        <aside className="trilheo-row min-w-0 p-5" aria-label="Precisa da sua atenção">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <span className="size-2 rounded-full bg-amber-500" aria-hidden="true" />
            Precisa da sua atenção
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">Prioridades de hoje, em ordem de risco.</p>
          <ul className="mt-4 divide-y divide-border">
            {model.attention.map((a) => (
              <li key={a.taskId} className="py-3 first:pt-0 last:pb-0">
                <Link href={a.href} className="block min-w-0 hover:underline">
                  <span className="block text-sm font-semibold leading-snug">{a.title}</span>
                </Link>
                <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 font-semibold",
                      a.kind === "late" ? "bg-destructive/10 text-destructive" : "bg-amber-100 text-amber-800",
                    )}
                  >
                    {a.kind === "late" ? "Atrasada" : "Hoje"}
                  </span>
                  <span>{a.spaceName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{a.dueLabel}</span>
                </span>
              </li>
            ))}
          </ul>
          {model.attention.length === 0 && (
            <p className="mt-4 text-sm text-muted-foreground">Tudo em dia por aqui.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function KpiButton({
  label,
  value,
  note,
  tone,
  selected,
  onClick,
}: {
  label: string;
  value: string;
  note: string;
  tone: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "trilheo-row min-w-0 p-4 text-left transition hover:-translate-y-px",
        selected && "ring-2 ring-primary",
      )}
    >
      <span className="block text-sm font-medium text-muted-foreground">{label}</span>
      <span className={cn("mt-2 block text-3xl font-bold tracking-tight tabular-nums", tone)}>{value}</span>
      <span className="mt-1 block text-xs text-muted-foreground">{note}</span>
    </button>
  );
}

type SectionWorkspace = OverviewViewModel["workspaces"][number];

function WorkspaceSection({
  orgSlug,
  workspace,
  filter,
  canCreateSpace,
  onCreateSpace,
  onReorder,
}: {
  orgSlug: string;
  workspace: SectionWorkspace;
  filter: Filter | null;
  canCreateSpace: boolean;
  onCreateSpace: (name: string) => void;
  onReorder: (orderedIds: string[]) => void;
}) {
  function move(index: number, dir: -1 | 1) {
    const next = index + dir;
    if (next < 0 || next >= workspace.spaces.length) return;
    const ids = workspace.spaces.map((s) => s.id);
    [ids[index], ids[next]] = [ids[next], ids[index]];
    onReorder(ids);
  }

  return (
    <section aria-label={workspace.name}>
      <div className="mb-3 flex min-w-0 flex-wrap items-center gap-3">
        {workspace.late > 0 ? (
          <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">
            {workspace.late} {workspace.late === 1 ? "atrasada" : "atrasadas"}
          </span>
        ) : (
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Fluxo saudável
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        {workspace.spaces.map((s, index) => (
          <SpaceCard
            key={s.id}
            orgSlug={orgSlug}
            space={s}
            match={matches(filter, s)}
            canMoveUp={index > 0}
            canMoveDown={index < workspace.spaces.length - 1}
            onMove={(dir) => move(index, dir)}
          />
        ))}
        {workspace.spaces.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhum space ainda.</p>
        )}
      </div>

      {canCreateSpace && (
        <NewInline placeholder="Nome do space" onCreate={onCreateSpace} label="Adicionar space" />
      )}
    </section>
  );
}

function SpaceCard({
  orgSlug,
  space,
  match,
  canMoveUp,
  canMoveDown,
  onMove,
}: {
  orgSlug: string;
  space: OverviewViewModel["workspaces"][number]["spaces"][number];
  match: boolean | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (dir: -1 | 1) => void;
}) {
  const href = `/${orgSlug}/workspace/${space.id}`;
  const noWorkflows = space.workflowCount === 0;

  return (
    <div
      className={cn(
        "trilheo-row flex min-w-0 flex-wrap items-center gap-4 p-4 transition",
        match === true && "border-primary ring-1 ring-primary",
        match === false && "opacity-40",
      )}
    >
      <Link href={href} className="flex min-w-0 flex-1 basis-72 items-center gap-4">
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl text-base font-bold",
            colorFor(space.id),
          )}
          aria-hidden="true"
        >
          {initialsOf(space.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate font-semibold tracking-tight">{space.name}</span>
            {noWorkflows ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                sem workflows
              </span>
            ) : space.late > 0 ? (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                {space.late} {space.late === 1 ? "atrasada" : "atrasadas"}
              </span>
            ) : (
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                em dia
              </span>
            )}
            {!noWorkflows && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold",
                  space.bottleneck ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground",
                )}
              >
                {space.bottleneck ? `Gargalo em ${space.bottleneck}` : "Fluxo livre"}
              </span>
            )}
          </span>

          <span className="mt-2.5 flex max-w-md items-center gap-3">
            <span
              role="img"
              aria-label={`Progresso de ${space.progress}%`}
              className="relative h-1.5 flex-1 rounded-full bg-muted"
            >
              <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${space.progress}%` }} />
              {[0, 25, 50, 75, 100].map((p) => (
                <span
                  key={p}
                  className={cn(
                    "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2",
                    p > 0 && p <= space.progress ? "border-primary bg-primary" : "border-border bg-card",
                  )}
                  style={{ left: `${p}%` }}
                />
              ))}
            </span>
            <span className="w-10 text-right text-xs font-semibold tabular-nums">{space.progress}%</span>
          </span>

          <span className="mt-1.5 block text-xs text-muted-foreground">{space.lastUpdateLabel}</span>
        </span>
      </Link>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-4 text-right">
          <span>
            <span className="block text-base font-bold tabular-nums leading-none">{space.open}</span>
            <span className="mt-1 block text-[10px] font-semibold tracking-wider text-muted-foreground">ABERTAS</span>
          </span>
          <span>
            <span
              className={cn(
                "block text-base font-bold tabular-nums leading-none",
                space.late > 0 ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {space.late}
            </span>
            <span className="mt-1 block text-[10px] font-semibold tracking-wider text-muted-foreground">ATRASADAS</span>
          </span>
        </div>

        {space.members.length > 0 && (
          <span className="flex items-center pl-1" aria-label={`${space.members.length + space.extraMembers} membros`}>
            {space.members.map((m) => (
              <span
                key={m.id}
                title={m.name}
                className={cn(
                  "-ml-2 flex size-7 items-center justify-center rounded-full border-2 border-card text-[10px] font-bold first:ml-0",
                  colorFor(m.id),
                )}
              >
                {initialsOf(m.name)}
              </span>
            ))}
            {space.extraMembers > 0 && (
              <span className="-ml-2 flex size-7 items-center justify-center rounded-full border-2 border-card bg-muted text-[10px] font-bold text-muted-foreground">
                +{space.extraMembers}
              </span>
            )}
          </span>
        )}

        <div className="flex items-center" aria-label={`Ordem de ${space.name}`}>
          <button
            type="button"
            className="size-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            onClick={() => onMove(-1)}
            disabled={!canMoveUp}
            title="Mover para cima"
            aria-label={`Mover ${space.name} para cima`}
          >
            ↑
          </button>
          <button
            type="button"
            className="size-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            onClick={() => onMove(1)}
            disabled={!canMoveDown}
            title="Mover para baixo"
            aria-label={`Mover ${space.name} para baixo`}
          >
            ↓
          </button>
        </div>
      </div>
    </div>
  );
}

function NewWorkspace({ onCreate }: { onCreate: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    await onCreate(name.trim());
    setSaving(false);
    setName("");
    setOpen(false);
  }

  if (!open) return <Button onClick={() => setOpen(true)}>Novo workspace</Button>;
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-wrap items-center gap-2">
      <Input placeholder="Nome do workspace" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <Button type="submit" disabled={saving}>
        {saving ? "..." : "Criar"}
      </Button>
      <Button type="button" variant="outline" onClick={() => setOpen(false)}>
        Cancelar
      </Button>
    </form>
  );
}

function NewInline({
  placeholder,
  label,
  onCreate,
}: {
  placeholder: string;
  label: string;
  onCreate: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    await onCreate(name.trim());
    setSaving(false);
    setName("");
    setOpen(false);
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="mt-3" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <form onSubmit={submit} className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
      <Input placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <Button type="submit" disabled={saving}>
        {saving ? "..." : "Criar"}
      </Button>
      <Button type="button" variant="outline" onClick={() => setOpen(false)}>
        Cancelar
      </Button>
    </form>
  );
}
