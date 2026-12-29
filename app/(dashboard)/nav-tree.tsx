"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import type { NavWorkspace } from "@/lib/modules/workspace/nav";

/**
 * Árvore lateral (desktop): workspace → espaço → workflow.
 * O item da rota atual fica destacado; espaços abrem e fecham pelo próprio <details>.
 */
export function NavTree({ orgSlug, workspaces }: { orgSlug: string; workspaces: NavWorkspace[] }) {
  const pathname = usePathname();

  return (
    <aside
      aria-label="Árvore do workspace"
      className="fixed bottom-0 left-[88px] top-0 hidden w-[248px] overflow-y-auto border-r border-border bg-card/60 px-3 py-4 lg:block"
    >
      {workspaces.length === 0 && (
        <p className="px-2 text-sm text-muted-foreground">Nenhum workspace ainda.</p>
      )}

      {workspaces.map((w) => (
        <div key={w.id} className="mb-5">
          <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {w.name}
          </p>
          <ul className="space-y-0.5">
            {w.spaces.map((s) => (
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
            {w.spaces.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">Sem espaços</li>}
          </ul>
        </div>
      ))}

      <Link
        href={`/${orgSlug}/workspace`}
        className="mt-2 block rounded-lg px-2 py-1.5 text-sm font-medium text-primary hover:bg-muted"
      >
        + Novo espaço
      </Link>
    </aside>
  );
}
