"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PROJECT_OUTCOME_LABELS, PROJECT_OUTCOMES } from "@/lib/modules/knowledge/constants";
import { closeProjectAction } from "@/lib/modules/knowledge/actions";

export type ProjectClosureData = {
  businessCaseTitle: string;
  total: number;
  done: number;
  concluded: boolean;
  retrospective: {
    outcome: string;
    problemType: string | null;
    whatWorked: string;
    whatDidnt: string;
    replicate: string;
    closedAt: string;
    closedByName: string | null;
  } | null;
};

/** Painel de encerramento na tela do projeto (fase 6). Só GESTOR+ vê o formulário. */
export function ProjectClosurePanel({
  orgSlug,
  listId,
  closure,
  canClose,
}: {
  orgSlug: string;
  listId: string;
  closure: ProjectClosureData;
  canClose: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (closure.retrospective) {
    const r = closure.retrospective;
    return (
      <section className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm shadow-sm dark:border-emerald-800 dark:bg-emerald-950">
        <p className="font-semibold">
          Projeto encerrado: {PROJECT_OUTCOME_LABELS[r.outcome as keyof typeof PROJECT_OUTCOME_LABELS] ?? r.outcome}
        </p>
        <p className="text-xs text-muted-foreground">
          Por {r.closedByName ?? "Usuário removido"} em {new Date(r.closedAt).toLocaleDateString("pt-BR")}
          {r.problemType ? ` · tipo de problema: ${r.problemType}` : ""}
        </p>
        <dl className="grid gap-2 md:grid-cols-3">
          <div>
            <dt className="text-xs font-medium text-muted-foreground">O que funcionou</dt>
            <dd>{r.whatWorked}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">O que não funcionou</dt>
            <dd>{r.whatDidnt}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">O que replicar</dt>
            <dd>{r.replicate}</dd>
          </div>
        </dl>
        <a href={`/${orgSlug}/knowledge`} className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
          Ver na página de conhecimento
        </a>
      </section>
    );
  }

  if (!closure.concluded) {
    return (
      <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
        Projeto de &quot;{closure.businessCaseTitle}&quot;: {closure.done} de {closure.total} tarefa(s) concluída(s).
        O encerramento libera quando todas estiverem concluídas.
      </p>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaving(true);
    const form = new FormData(event.currentTarget);
    const result = await closeProjectAction({
      listId,
      outcome: form.get("outcome"),
      problemType: String(form.get("problemType") ?? "") || null,
      whatWorked: form.get("whatWorked"),
      whatDidnt: form.get("whatDidnt"),
      replicate: form.get("replicate"),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          Todas as tarefas estão concluídas. Registre o que aconteceu neste projeto para o time aprender com ele.
        </p>
        {canClose && !open && <Button onClick={() => setOpen(true)}>Encerrar projeto</Button>}
      </div>

      {!canClose && (
        <p className="text-xs text-muted-foreground">Só gestores e administradores podem encerrar o projeto.</p>
      )}

      {canClose && open && (
        <form onSubmit={onSubmit} className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="outcome">Resultado</Label>
            <Select id="outcome" name="outcome" required defaultValue="">
              <option value="" disabled>
                Escolha
              </option>
              {PROJECT_OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {PROJECT_OUTCOME_LABELS[o]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="problemType">Tipo de problema (opcional)</Label>
            <Input id="problemType" name="problemType" maxLength={60} placeholder="Ex.: processo manual" />
          </div>
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="whatWorked">O que funcionou</Label>
            <Textarea id="whatWorked" name="whatWorked" required minLength={3} maxLength={2000} rows={3} />
          </div>
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="whatDidnt">O que não funcionou</Label>
            <Textarea id="whatDidnt" name="whatDidnt" required minLength={3} maxLength={2000} rows={3} />
          </div>
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="replicate">O que replicar em outros projetos</Label>
            <Textarea id="replicate" name="replicate" required minLength={3} maxLength={2000} rows={3} />
          </div>
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive md:col-span-2">
              {error}
            </p>
          )}
          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Salvando..." : "Encerrar projeto"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
