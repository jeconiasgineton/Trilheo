"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PhaseDeleteDialog } from "@/components/shared/phase-delete-dialog";
import type { PhaseDeleteSummary } from "@/lib/modules/phase/delete-confirmation";
import { AutomationsEditor, type AutomationView } from "./automations-editor";
import type { MapCase } from "./automations-map";
import {
  createStageAction,
  deleteStageAction,
  getStageDeleteSummaryAction,
  deleteWorkflowAction,
  reorderStagesAction,
  setStageFormsAction,
  updateStageAction,
  updateWorkflowAction,
} from "@/lib/modules/workflow/actions";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };
type SummaryResult = { ok: true; data: PhaseDeleteSummary } | { ok: false; error: string };

type Props = {
  orgSlug: string;
  workflow: {
    id: string;
    name: string;
    description: string | null;
    identifierFieldIds: string[];
    identifierUnique: boolean;
    allowBackward: boolean;
    allowSkipStages: boolean;
    allowReopen: boolean;
    isActive: boolean;
  };
  stages: {
    id: string;
    name: string;
    color: string | null;
    forms: { templateId: string; required: boolean }[];
  }[];
  templates: {
    id: string;
    title: string;
    fields: { id: string; label: string; type: string; options: unknown }[];
  }[];
  availableTemplates: { id: string; title: string }[];
  groups: { id: string; name: string }[];
  automations: AutomationView[];
  cases: MapCase[];
};

/**
 * Configuração do workflow (somente gestores). Cada ação salva no servidor e
 * recarrega a página; erros aparecem no topo.
 */
export function WorkflowConfigClient({ orgSlug, workflow, stages, templates, availableTemplates, groups, automations, cases }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newStage, setNewStage] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; summary: PhaseDeleteSummary } | null>(null);
  const [deleting, setDeleting] = useState(false);

  /** Abre a confirmação com o resumo da etapa. Nada é excluído aqui. */
  async function requestDeleteStage(id: string) {
    const result = (await getStageDeleteSummaryAction(id)) as SummaryResult;
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDeleteTarget({ id, summary: result.data });
  }

  async function confirmDeleteStage() {
    if (!deleteTarget) return;
    setDeleting(true);
    await run(() => deleteStageAction(deleteTarget.id) as Promise<Result>);
    setDeleting(false);
    setDeleteTarget(null);
  }

  const templateById = new Map(templates.map((t) => [t.id, t]));
  const firstStage = stages[0];
  // Campos do identificador: escolhidos entre os campos dos formulários da primeira etapa.
  const identifierOptions = (firstStage?.forms ?? [])
    .map((f) => templateById.get(f.templateId))
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .flatMap((t) => t.fields.map((f) => ({ id: f.id, label: `${t.title} · ${f.label}` })));

  async function run(fn: () => Promise<Result>) {
    setBusy(true);
    setError(null);
    const result = await fn();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  function saveFlags(patch: Record<string, unknown>) {
    return run(() => updateWorkflowAction({ id: workflow.id, ...patch }) as Promise<Result>);
  }

  function toggleIdentifierField(fieldId: string) {
    const current = workflow.identifierFieldIds;
    const next = current.includes(fieldId) ? current.filter((x) => x !== fieldId) : [...current, fieldId];
    return saveFlags({ identifierFieldIds: next.length ? next : null });
  }

  function moveStage(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= stages.length) return;
    const ids = stages.map((s) => s.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    return run(() => reorderStagesAction({ workflowId: workflow.id, orderedIds: ids }) as Promise<Result>);
  }

  function saveStageForms(stageId: string, forms: { templateId: string; required: boolean }[]) {
    return run(() => setStageFormsAction({ stageId, forms }) as Promise<Result>);
  }

  async function removeWorkflow() {
    if (!window.confirm("Excluir este workflow? Só é possível se não houver casos.")) return;
    setBusy(true);
    const result = (await deleteWorkflowAction(workflow.id)) as Result;
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.push(`/${orgSlug}/workflows`);
  }

  const inputClass = "rounded-md border border-input bg-card px-2.5 py-1.5 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring";
  const buttonClass = "rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium shadow-sm transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-8 p-4 sm:p-6">
      {deleteTarget && (
        <PhaseDeleteDialog
          summary={deleteTarget.summary}
          busy={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDeleteStage}
        />
      )}
      <header>
        <h1 className="trilheo-heading text-xl font-semibold sm:text-2xl">Configurar: {workflow.name}</h1>
        {workflow.description && <p className="text-sm text-muted-foreground">{workflow.description}</p>}
      </header>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-3">
        <h2 className="trilheo-heading font-semibold">Regras de movimento</h2>
        {(
          [
            ["allowBackward", "Permitir voltar etapas (gestores e admins)"],
            ["allowSkipStages", "Permitir pular etapas"],
            ["allowReopen", "Permitir reabrir casos concluídos (gestores e admins)"],
            ["identifierUnique", "Identificador único (não repetir entre casos abertos)"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy}
              checked={workflow[key]}
              onChange={(e) => saveFlags({ [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="trilheo-heading font-semibold">Campos do identificador</h2>
        <p className="text-xs text-muted-foreground">
          Campos dos formulários da primeira etapa que formam a chave do caso (ex.: placa + data).
        </p>
        {identifierOptions.length === 0 && (
          <p className="text-sm text-muted-foreground">Adicione formulários à primeira etapa para escolher campos.</p>
        )}
        <div className="flex flex-col gap-1">
          {identifierOptions.map((opt) => (
            <label key={opt.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={busy}
                checked={workflow.identifierFieldIds.includes(opt.id)}
                onChange={() => toggleIdentifierField(opt.id)}
              />
              {opt.label}
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="trilheo-heading font-semibold">Etapas</h2>
        {stages.map((stage, index) => (
          <StageEditor
            key={stage.id}
            stage={stage}
            index={index}
            total={stages.length}
            busy={busy}
            inputClass={inputClass}
            buttonClass={buttonClass}
            templateTitle={(id) => templateById.get(id)?.title ?? availableTemplates.find((t) => t.id === id)?.title ?? id}
            availableTemplates={availableTemplates}
            onMove={(delta) => moveStage(index, delta)}
            onRename={(name) => run(() => updateStageAction({ id: stage.id, name }) as Promise<Result>)}
            onDelete={() => requestDeleteStage(stage.id)}
            onSaveForms={(forms) => saveStageForms(stage.id, forms)}
          />
        ))}

        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newStage.trim()) return;
            await run(() => createStageAction({ workflowId: workflow.id, name: newStage }) as Promise<Result>);
            setNewStage("");
          }}
        >
          <input
            className={inputClass + " flex-1"}
            placeholder="Nova etapa (ex.: Check list doca)"
            value={newStage}
            maxLength={80}
            onChange={(e) => setNewStage(e.target.value)}
          />
          <button type="submit" disabled={busy} className={buttonClass}>
            Adicionar etapa
          </button>
        </form>
      </section>

      <div className="border-t border-border pt-6">
        <AutomationsEditor
          workflowId={workflow.id}
          stages={stages}
          templates={templates}
          groups={groups}
          automations={automations}
          cases={cases}
        />
      </div>

      <section className="space-y-2 border-t border-border pt-4">
        <button type="button" onClick={removeWorkflow} disabled={busy} className="rounded-sm text-sm text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Excluir workflow
        </button>
      </section>
    </div>
  );
}

function StageEditor({
  stage,
  index,
  total,
  busy,
  inputClass,
  buttonClass,
  templateTitle,
  availableTemplates,
  onMove,
  onRename,
  onDelete,
  onSaveForms,
}: {
  stage: Props["stages"][number];
  index: number;
  total: number;
  busy: boolean;
  inputClass: string;
  buttonClass: string;
  templateTitle: (id: string) => string;
  availableTemplates: Props["availableTemplates"];
  onMove: (delta: -1 | 1) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onSaveForms: (forms: { templateId: string; required: boolean }[]) => void;
}) {
  const [name, setName] = useState(stage.name);
  const [addId, setAddId] = useState("");
  const assigned = new Set(stage.forms.map((f) => f.templateId));
  const choices = availableTemplates.filter((t) => !assigned.has(t.id));

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{index + 1}.</span>
        <input
          className={inputClass + " flex-1"}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== stage.name && onRename(name.trim())}
        />
        <button type="button" className={buttonClass} disabled={busy || index === 0} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button type="button" className={buttonClass} disabled={busy || index === total - 1} onClick={() => onMove(1)}>
          ↓
        </button>
        <button type="button" className={buttonClass} disabled={busy} onClick={onDelete}>
          Excluir
        </button>
      </div>

      <ul className="space-y-1">
        {stage.forms.map((f) => (
          <li key={f.templateId} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1">{templateTitle(f.templateId)}</span>
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                disabled={busy}
                checked={f.required}
                onChange={(e) =>
                  onSaveForms(
                    stage.forms.map((x) => (x.templateId === f.templateId ? { ...x, required: e.target.checked } : x)),
                  )
                }
              />
              obrigatório
            </label>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => onSaveForms(stage.forms.filter((x) => x.templateId !== f.templateId))}
            >
              Remover
            </button>
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        <select className={inputClass + " flex-1"} value={addId} onChange={(e) => setAddId(e.target.value)}>
          <option value="">Adicionar formulário…</option>
          {choices.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !addId}
          onClick={() => {
            onSaveForms([...stage.forms, { templateId: addId, required: true }]);
            setAddId("");
          }}
        >
          Adicionar
        </button>
      </div>
    </div>
  );
}
