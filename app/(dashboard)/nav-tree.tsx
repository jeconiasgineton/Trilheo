"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import type { NavWorkspace } from "@/lib/modules/workspace/nav";

/** Iniciais para o ícone do combo (mesma regra do resto do app). */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Árvore lateral (desktop): um workspace por vez, escolhido num combo no topo.
 * A escolha vai para a URL (?ws=), e a página de Workspace mostra esse mesmo workspace.
 * Sem escolha, abre no workspace da página atual; senão, no primeiro.
 * Espaços abrem e fecham pelo próprio <details>; o item da rota atual fica destacado.
 */
export function NavTree({ orgSlug, workspaces }: { orgSlug: string; workspaces: NavWorkspace[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const listPath = `/${orgSlug}/workspace`;
  const onListPage = pathname === listPath;
  const selectedId = onListPage ? searchParams.get("ws") : null;

  const routeWorkspace = workspaces.find((w) =>
    w.spaces.some((s) => pathname.includes(s.id) || s.workflows.some((f) => pathname.includes(f.id))),
  );
  const current = workspaces.find((w) => w.id === selectedId) ?? routeWorkspace ?? workspaces[0] ?? null;

  return (
    <aside
      aria-label="Árvore do workspace"
      className="fixed bottom-0 left-[88px] top-0 hidden w-[248px] overflow-y-auto border-r border-border bg-card/60 px-3 py-4 lg:block"
    >
      {current === null && <p className="px-2 text-sm text-muted-foreground">Você ainda não tem acesso a nenhum workspace. Peça para um gestor adicionar você.</p>}

      {current && (
        <>
          <div className="mb-4 flex items-center gap-2.5">
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary"
              aria-hidden="true"
            >
              {initialsOf(current.name)}
            </span>
            <label className="sr-only" htmlFor="nav-workspace-switch">
              Workspace
            </label>
            <select
              id="nav-workspace-switch"
              value={current.id}
              onChange={(e) => router.push(`${listPath}?ws=${encodeURIComponent(e.target.value)}`)}
              className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-2.5 text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <ul className="space-y-0.5">
            {current.spaces.map((s) => (
              <li key={s.id}>
                <details open className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-foreground hover:bg-muted [&::-webkit-details-marker]:hidden">
                    <span aria-hidden="true" className="inline-block w-3 text-[10px] text-muted-foreground transition-transform group-open:rotate-90">
                      ▸
                    </span>
                    <Link
                      href={`/${orgSlug}/workspace/${s.id}`}
                      className="min-w-0 flex-1 truncate"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {s.name}
                    </Link>
                  </summary>
                  <ul className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-border pl-2">
                    {s.workflows.map((wf) => {
                      const href = `/${orgSlug}/workflows/${wf.id}`;
                      const active = pathname === href || pathname.startsWith(`${href}/`);
                      return (
                        <li key={wf.id}>
                          <Link
                            href={href}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "block truncate rounded-md px-2 py-1 text-[13px] transition-colors hover:bg-muted hover:text-foreground",
                              active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground",
                            )}
                          >
                            {wf.name}
                          </Link>
                        </li>
                      );
                    })}
                    {s.workflows.length === 0 && (
                      <li className="px-2 py-1 text-xs text-muted-foreground">Sem workflows</li>
                    )}
                  </ul>
                </details>
              </li>
            ))}
            {current.spaces.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">Sem espaços</li>}
          </ul>

          <Link
            href={`/${orgSlug}/workspace`}
            className="mt-2 block rounded-lg px-2 py-1.5 text-sm font-medium text-primary hover:bg-muted"
          >
            + Novo espaço
          </Link>
        </>
      )}
    </aside>
  );
}
