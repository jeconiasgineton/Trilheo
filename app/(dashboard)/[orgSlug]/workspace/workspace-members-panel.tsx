"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type WorkspaceRoleValue = "CONVIDADO" | "MEMBRO" | "LIDER" | "GESTOR";

const ROLE_LABEL: Record<WorkspaceRoleValue, string> = {
  CONVIDADO: "Convidado",
  MEMBRO: "Membro",
  LIDER: "Líder",
  GESTOR: "Gestor",
};
const ROLE_ORDER: WorkspaceRoleValue[] = ["CONVIDADO", "MEMBRO", "LIDER", "GESTOR"];

export type PanelMember = { id: string; name: string | null; email: string; role: WorkspaceRoleValue };
export type PanelCandidate = { id: string; name: string | null; email: string };

/**
 * Pessoas de um workspace. Quem gerencia (GESTOR ou acima dentro do workspace)
 * adiciona e remove; só ADMIN e OWNER mudam o papel, como o perfil da pessoa.
 */
export function WorkspaceMembersPanel({
  members,
  candidates,
  canChangeRole,
  onAdd,
  onRemove,
  onRole,
}: {
  members: PanelMember[];
  /** null quando quem vê não pode gerenciar. */
  candidates: PanelCandidate[] | null;
  canChangeRole: boolean;
  onAdd: (userId: string) => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
  onRole: (userId: string, role: WorkspaceRoleValue) => Promise<void>;
}) {
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ws-members-title" className="trilheo-row p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="ws-members-title" className="text-sm font-semibold">
          Pessoas neste workspace <span className="font-normal text-muted-foreground">({members.length})</span>
        </h2>
      </div>

      {members.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Ninguém foi adicionado ainda. Quem não foi adicionado não vê este workspace.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {members.map((m) => (
            <li key={m.id} className="flex min-w-0 flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.name ?? m.email}</p>
                {m.name && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
              </div>
              {canChangeRole ? (
                <Select
                  aria-label={`Papel de ${m.name ?? m.email} neste workspace`}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) => run(() => onRole(m.id, e.target.value as WorkspaceRoleValue))}
                  className="h-8 w-36 text-sm"
                >
                  {ROLE_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              ) : (
                <span className={cn("rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground")}>
                  {ROLE_LABEL[m.role]}
                </span>
              )}
              {candidates !== null && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => run(() => onRemove(m.id))}
                  aria-label={`Remover ${m.name ?? m.email} deste workspace`}
                >
                  Remover
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {candidates !== null && (
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-4">
          {candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todas as pessoas da organização já estão aqui.</p>
          ) : (
            <>
              <Select
                aria-label="Pessoa para adicionar"
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                className="h-9 min-w-0 max-w-xs flex-1 text-sm"
              >
                <option value="">Escolher pessoa…</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name ?? c.email}
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                disabled={!pick || busy}
                onClick={() =>
                  run(async () => {
                    await onAdd(pick);
                    setPick("");
                  })
                }
              >
                Adicionar ao workspace
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
