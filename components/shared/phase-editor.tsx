"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhaseDeleteDialog } from "@/components/shared/phase-delete-dialog";
import type { PhaseDeleteSummary } from "@/lib/modules/phase/delete-confirmation";

/**
 * Editor de fases compartilhado (tarefas, ideias e workflows). Cada ambiente
 * entrega as próprias ações; a tela cuida de criar, renomear, reordenar e
 * excluir com destino para os itens.
 */
export type EditorPhase = {
  id: string;
  name: string;
  itemCount: number;
  isFinal?: boolean;
  /** Motivo, vindo do servidor, pelo qual a fase não pode ser excluída. */
  blockedReason?: string | null;
};

export type PhaseActionResult = { ok: boolean; error?: string };

export type PhaseActions = {
  create: (name: string) => Promise<PhaseActionResult>;
  rename: (id: string, name: string) => Promise<PhaseActionResult>;
  reorder: (orderedIds: string[]) => Promise<PhaseActionResult>;
  remove: (id: string, moveToId: string | null) => Promise<PhaseActionResult>;
};

/** Ordem nova de uma fase trocada com a vizinha; null quando não há vizinha. */
export function swapOrder(ids: string[], index: number, dir: -1 | 1): string[] | null {
  const next = index + dir;
  if (next < 0 || next >= ids.length) return null;
  const out = [...ids];
  [out[index], out[next]] = [out[next], out[index]];
  return out;
}

/**
 * Resumo mostrado na confirmação de exclusão, montado a partir do que a tela já sabe.
 * `protectFinal`: a fase de conclusão não pode ser excluída (tarefas). Ideias não têm essa regra.
 */
export function phaseDeleteSummary(
  phase: EditorPhase,
  total: number,
  itemLabel: string,
  protectFinal = false,
): PhaseDeleteSummary {
  let blockedReason: string | null = phase.blockedReason ?? null;
  if (!blockedReason && total <= 1) blockedReason = "A última fase não pode ser excluída.";
  else if (!blockedReason && protectFinal && phase.isFinal) blockedReason = "A fase de conclusão não pode ser excluída.";
  return {
    phaseName: phase.name,
    blockedReason,
    itemCount: phase.itemCount,
    itemLabel,
    consequences:
      phase.itemCount > 0 ? [`Os ${itemLabel} desta fase serão movidos para a fase escolhida.`] : [],
  };
}

export function PhaseEditor({
  phases,
  actions,
  itemLabel,
  canManage = true,
  finalLabel,
  protectFinal = false,
  renderRowExtra,
  renderRowDetails,
  onChanged,
}: {
  phases: EditorPhase[];
  actions: PhaseActions;
  itemLabel: string;
  canManage?: boolean;
  /** Texto da marca de fase de conclusão. Sem ele, a marca não aparece. */
  finalLabel?: string;
  protectFinal?: boolean;
  /** Controles extras por fase (ex.: tipo de estágio na inovação). */
  renderRowExtra?: (phase: EditorPhase) => ReactNode;
  /** Conteúdo em linha própria, abaixo de cada fase (ex.: formulários da etapa). */
  renderRowDetails?: (phase: EditorPhase) => ReactNode;
  /** Chamado depois de cada alteração bem-sucedida, quando a tela precisa reagir além do refresh. */
  onChanged?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [deleting, setDeleting] = useState<EditorPhase | null>(null);

  async function run(action: () => Promise<PhaseActionResult>): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Não foi possível concluir a alteração.");
      return false;
    }
    onChanged?.();
    return true;
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    if (await run(() => actions.create(newName.trim()))) setNewName("");
  }

  async function saveRename(id: string) {
    const name = draftName.trim();
    if (!name) return;
    if (await run(() => actions.rename(id, name))) setEditingId(null);
  }

  async function move(index: number, dir: -1 | 1) {
    const ids = swapOrder(
      phases.map((p) => p.id),
      index,
      dir,
    );
    if (ids) await run(() => actions.reorder(ids));
  }

  async function confirmDelete(destinationId: string | null) {
    if (!deleting) return;
    const ok = await run(() => actions.remove(deleting.id, destinationId));
    if (ok) setDeleting(null);
  }

  const destinations = deleting ? phases.filter((p) => p.id !== deleting.id).map((p) => ({ id: p.id, name: p.name })) : [];

  return (
    <section aria-labelledby="phase-editor-title" className="space-y-3 rounded-lg border border-border bg-card p-4">
      <h2 id="phase-editor-title" className="text-sm font-semibold">
        Fases ({phases.length})
      </h2>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <ol className="space-y-1.5">
        {phases.map((phase, index) => (
          <li
            key={phase.id}
            data-phase-row={phase.name}
            className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5"
          >
            {canManage && editingId === phase.id ? (
              <form
                className="flex flex-1 items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveRename(phase.id);
                }}
              >
                <Input
                  aria-label={`Novo nome de ${phase.name}`}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingId(null);
                  }}
                  autoFocus
                  disabled={busy}
                />
                <Button type="submit" size="sm" disabled={busy || !draftName.trim()}>
                  Salvar
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditingId(null)} disabled={busy}>
                  Cancelar
                </Button>
              </form>
            ) : (
              <>
                <span className="flex-1 text-sm">
                  {phase.name}
                  {finalLabel && phase.isFinal && (
                    <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                      {finalLabel}
                    </span>
                  )}
                </span>
                {renderRowExtra?.(phase)}
                <span className="text-xs text-muted-foreground">
                  {phase.itemCount} {itemLabel}
                </span>
                {canManage && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Mover ${phase.name} para cima`}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                      onClick={() => move(index, -1)}
                      disabled={busy || index === 0}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Mover ${phase.name} para baixo`}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                      onClick={() => move(index, 1)}
                      disabled={busy || index === phases.length - 1}
                    >
                      ↓
                    </button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(phase.id);
                        setDraftName(phase.name);
                      }}
                      disabled={busy}
                    >
                      Renomear
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleting(phase)} disabled={busy}>
                      Excluir
                    </Button>
                  </div>
                )}
              </>
            )}
            {renderRowDetails && <div className="w-full">{renderRowDetails(phase)}</div>}
          </li>
        ))}
      </ol>

      {canManage && (
        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <Input
            aria-label="Nome da nova fase"
            placeholder="Nova fase"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={busy}
          />
          <Button type="submit" size="sm" disabled={busy || !newName.trim()}>
            Adicionar fase
          </Button>
        </form>
      )}

      {deleting && (
        <PhaseDeleteDialog
          summary={phaseDeleteSummary(deleting, phases.length, itemLabel, protectFinal)}
          busy={busy}
          destinations={destinations}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        />
      )}
    </section>
  );
}
