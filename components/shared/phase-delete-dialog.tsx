"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  canConfirmPhaseDelete,
  type PhaseDeleteSummary,
} from "@/lib/modules/phase/delete-confirmation";

/**
 * Confirmação de exclusão de fase. Mostra o que será afetado e só libera o
 * botão de excluir quando a pessoa digita o nome exato da fase. Quando a
 * exclusão está bloqueada, mostra só o motivo e o botão de fechar.
 */
export function PhaseDeleteDialog({
  summary,
  busy = false,
  destinations,
  onCancel,
  onConfirm,
}: {
  summary: PhaseDeleteSummary;
  busy?: boolean;
  /** Fases para onde os itens vão. Quando há itens, a escolha é obrigatória. */
  destinations?: { id: string; name: string }[];
  onCancel: () => void;
  onConfirm: (destinationId: string | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [destinationId, setDestinationId] = useState(destinations?.[0]?.id ?? "");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const needsDestination = !summary.blockedReason && summary.itemCount > 0 && !!destinations?.length;
  const confirmable =
    canConfirmPhaseDelete(summary, typed) && (!needsDestination || destinationId !== "");
  const titleId = "phase-delete-title";
  const descId = "phase-delete-desc";

  useEffect(() => {
    cancelRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (confirmable && !busy) onConfirm(needsDestination ? destinationId : null);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => !busy && onCancel()}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full max-w-md space-y-4 rounded-lg bg-background p-5 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id={titleId} className="font-semibold">
          Excluir a fase &quot;{summary.phaseName}&quot;?
        </h3>

        <div id={descId} className="space-y-2 text-sm">
          {summary.blockedReason ? (
            <p role="alert" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-amber-950 dark:bg-amber-950 dark:text-amber-50">
              {summary.blockedReason}
            </p>
          ) : (
            <>
              <p>
                {summary.itemCount > 0
                  ? `Há ${summary.itemCount} ${summary.itemLabel} nesta fase.`
                  : `Não há ${summary.itemLabel} nesta fase.`}
              </p>
              {summary.consequences.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {summary.consequences.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              )}
              <p className="text-destructive">Esta ação não pode ser desfeita.</p>
            </>
          )}
        </div>

        <form onSubmit={submit} className="space-y-4">
          {needsDestination && (
            <div className="space-y-1">
              <Label htmlFor="phase-delete-destination">Mover os itens para</Label>
              <Select
                id="phase-delete-destination"
                value={destinationId}
                onChange={(e) => setDestinationId(e.target.value)}
                disabled={busy}
              >
                {destinations!.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {!summary.blockedReason && (
            <div className="space-y-1">
              <Label htmlFor="phase-delete-confirm">
                Para confirmar, digite o nome da fase: <span className="font-semibold">{summary.phaseName}</span>
              </Label>
              <Input
                id="phase-delete-confirm"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                disabled={busy}
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button ref={cancelRef} type="button" variant="outline" onClick={onCancel} disabled={busy}>
              {summary.blockedReason ? "Entendi" : "Cancelar"}
            </Button>
            {!summary.blockedReason && (
              <Button type="submit" variant="destructive" disabled={!confirmable || busy}>
                {busy ? "Excluindo…" : "Excluir fase"}
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
