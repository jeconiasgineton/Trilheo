"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createWorkflowAction } from "@/lib/modules/workflow/actions";

type WorkflowSummary = {
  id: string;
  name: string;
  description: string | null;
  areaId: string | null;
  isActive: boolean;
  _count: { stages: number };
};

/**
 * Workflows: fluxos com etapas, formulários por etapa e casos. Quem
 * tem `workflow:manage` (GESTOR+) cria e configura; os demais veem os
 * workflows que estão liberados para o seu grupo.
 */
export function WorkflowsListClient({
  orgSlug,
  workflows,
  canManage,
}: {
  orgSlug: string;
  workflows: WorkflowSummary[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [identifierUnique, setIdentifierUnique] = useState(false);
  const [allowBackward, setAllowBackward] = useState(false);
  const [allowSkipStages, setAllowSkipStages] = useState(false);
  const [allowReopen, setAllowReopen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const result = await createWorkflowAction({
      name,
      description: description.trim() || null,
      identifierUnique,
      allowBackward,
      allowSkipStages,
      allowReopen,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.push(`/${orgSlug}/workflows/${result.data.id}/config`);
  }

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-7 p-4">
      <header>
        <h1 className="trilheo-heading text-2xl font-semibold">Workflows</h1>
        <p className="text-sm text-muted-foreground">
          Fluxos com etapas, formulários por etapa e casos que avançam pelo processo.
        </p>
      </header>

      {workflows.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Nenhum workflow disponível para você.
        </p>
      ) : (
        <ul className="space-y-2">
          {workflows.map((w) => (
            <li key={w.id}>
              <Link
                href={`/${orgSlug}/workflows/${w.id}`}
                className="block rounded-lg border border-border bg-card px-4 py-3 shadow-sm trilheo-row transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{w.name}</span>
                  {!w.isActive && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Desativado</span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {w._count.stages} {w._count.stages === 1 ? "etapa" : "etapas"}
                  {w.description ? ` · ${w.description}` : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <form onSubmit={create} className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-sm">
          <h2 className="trilheo-heading text-sm font-semibold">Novo workflow</h2>
          <Input placeholder="Nome (ex.: Portaria → Doca → Saída)" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input placeholder="Descrição (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">Regras de movimentação (padrão: desligadas)</legend>
            <label className="flex min-w-0 flex-wrap items-center gap-2">
              <input type="checkbox" checked={identifierUnique} onChange={(e) => setIdentifierUnique(e.target.checked)} />
              Não permitir dois casos abertos com a mesma identificação
            </label>
            <label className="flex min-w-0 flex-wrap items-center gap-2">
              <input type="checkbox" checked={allowBackward} onChange={(e) => setAllowBackward(e.target.checked)} />
              Permitir voltar casos para etapa anterior (gestor)
            </label>
            <label className="flex min-w-0 flex-wrap items-center gap-2">
              <input type="checkbox" checked={allowSkipStages} onChange={(e) => setAllowSkipStages(e.target.checked)} />
              Permitir pular etapas
            </label>
            <label className="flex min-w-0 flex-wrap items-center gap-2">
              <input type="checkbox" checked={allowReopen} onChange={(e) => setAllowReopen(e.target.checked)} />
              Permitir reabrir casos concluídos (gestor)
            </label>
          </fieldset>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={saving || !name.trim()}>
            {saving ? "Criando…" : "Criar workflow"}
          </Button>
        </form>
      )}
    </div>
  );
}
