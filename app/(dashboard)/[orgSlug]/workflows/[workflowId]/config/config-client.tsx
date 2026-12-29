"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PhaseEditor, type EditorPhase, type PhaseActionResult } from "@/components/shared/phase-editor";
import { AutomationsEditor, type AutomationView } from "./automations-editor";
import type { MapCase } from "./automations-map";
import {
  createStageAction,
  deleteStageAction,
  deleteWorkflowAction,
  reorderStagesAction,
  setStageFormsAction,
  updateStageAction,
  updateWorkflowAction,
} from "@/lib/modules/workflow/actions";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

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
    /** Casos na etapa. */
    itemCount: number;
    /** Motivo pelo qual a etapa não pode ser excluída (null quando pode). */
    blockedReason: string | null;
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
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const phases: EditorPhase[] = stages.map((s) => ({
    id: s.id,
    name: s.name,
    itemCount: s.itemCount,
    blockedReason: s.blockedReason,
  }));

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

  function saveStageForms(stageId: string, forms: { templateId: string; required: boolean }[]) {
    return run(() => setStageFormsAction({ stageId, forms }) as Promise<Result>);
  }

  async function removeWorkflow() {
    if (!window.confirm("Excluir este workflow? Só é possível se não houver casos.")) return;
    setBusy(true);
    const result = (await deleteWorkflowAction(workflow.id)) as Result;
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.push(`/${orgSlug}/workspace`);
  }

  const inputClass = "rounded-md border border-input bg-background px-2 py-1 text-sm";
  const buttonClass = "rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Configurar: {workflow.name}</h1>
        {workflow.description && <p className="text-sm text-muted-foreground">{workflow.description}</p>}
      </header>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Regras de movimento</h2>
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
        <h2 className="text-base font-semibold tracking-tight">Campos do identificador</h2>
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
        <PhaseEditor
          phases={phases}
          itemLabel="casos"
          actions={{
            create: (name) => createStageAction({ workflowId: workflow.id, name }) as Promise<PhaseActionResult>,
            rename: (id, name) => updateStageAction({ id, name }) as Promise<PhaseActionResult>,
            reorder: (orderedIds) =>
              reorderStagesAction({ workflowId: workflow.id, orderedIds }) as Promise<PhaseActionResult>,
            remove: (id) => deleteStageAction(id) as Promise<PhaseActionResult>,
          }}
          renderRowDetails={(phase) => {
            const stage = stageById.get(phase.id);
            if (!stage) return null;
            return (
              <StageForms
                stage={stage}
                busy={busy}
                inputClass={inputClass}
                buttonClass={buttonClass}
                templateTitle={(id) =>
                  templateById.get(id)?.title ?? availableTemplates.find((t) => t.id === id)?.title ?? id
                }
                availableTemplates={availableTemplates}
                onSaveForms={(forms) => saveStageForms(stage.id, forms)}
              />
            );
          }}
          onChanged={() => router.refresh()}
        />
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
        <button type="button" onClick={removeWorkflow} disabled={busy} className="text-sm text-destructive hover:underline">
          Excluir workflow
        </button>
      </section>
    </div>
  );
}

/** Formulários vinculados à fase: obrigatoriedade, remoção e inclusão. */
function StageForms({
  stage,
  busy,
  inputClass,
  buttonClass,
  templateTitle,
  availableTemplates,
  onSaveForms,
}: {
  stage: Props["stages"][number];
  busy: boolean;
  inputClass: string;
  buttonClass: string;
  templateTitle: (id: string) => string;
  availableTemplates: Props["availableTemplates"];
  onSaveForms: (forms: { templateId: string; required: boolean }[]) => void;
}) {
  const [addId, setAddId] = useState("");
  const assigned = new Set(stage.forms.map((f) => f.templateId));
  const choices = availableTemplates.filter((t) => !assigned.has(t.id));

  return (
    <div className="space-y-2 rounded-md bg-muted/40 p-3">
      <p className="text-xs font-medium text-muted-foreground">Formulários desta fase</p>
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
        <select
          aria-label={`Formulário para ${stage.name}`}
          className={inputClass + " flex-1"}
          value={addId}
          onChange={(e) => setAddId(e.target.value)}
        >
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
