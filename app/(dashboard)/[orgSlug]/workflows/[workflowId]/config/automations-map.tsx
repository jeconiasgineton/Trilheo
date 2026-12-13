"use client";

import { useState } from "react";
import { reorderAutomationsAction, simulateAutomationAction } from "@/lib/modules/workflow/actions";
import type { AutomationView } from "./automations-editor";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };
export type MapCase = { id: string; identifier: string | null; stageName: string };
type Stage = { id: string; name: string };
type Outcome = "ok" | "blocked" | "skipped" | "error" | "none";
type SimResult = {
  enabled: boolean;
  fires: boolean;
  trigger: string;
  outcome: Outcome;
  detail: string;
  winner: { id: string; name: string } | null;
  conditions?: { label: string; matched: boolean }[];
};

const OUTCOME_LABEL: Record<Outcome, string> = {
  ok: "Executaria",
  blocked: "Seria bloqueada",
  skipped: "Ficaria para trás",
  error: "Falharia",
  none: "Não dispara",
};

const buttonClass = "rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium shadow-sm transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40";

/** Etapa onde a regra é avaliada (origem do gatilho). */
function originOf(a: AutomationView): string | undefined {
  const stageId = (a.triggerConfig as { stageId?: unknown }).stageId;
  return typeof stageId === "string" ? stageId : undefined;
}

/**
 * Mapa das regras: uma coluna por etapa, com as regras que avaliam nela.
 * A ordem vale só dentro da etapa: a regra mais acima move o caso primeiro.
 */
export function AutomationsMap({
  workflowId,
  stages,
  automations,
  cases,
  describe,
  busy,
  onRun,
}: {
  workflowId: string;
  stages: Stage[];
  automations: AutomationView[];
  cases: MapCase[];
  describe: (a: AutomationView) => string;
  busy: boolean;
  onRun: (fn: () => Promise<Result>) => Promise<void>;
}) {
  async function move(stageId: string, rules: AutomationView[], index: number, delta: -1 | 1) {
    const ids = rules.map((r) => r.id);
    const target = index + delta;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await onRun(() => reorderAutomationsAction({ workflowId, stageId, orderedIds: ids }) as Promise<Result>);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Mapa de regras</p>
      <p className="text-[11px] text-muted-foreground">
        Dentro de cada etapa, a regra mais acima tem prioridade: se duas moverem o caso no mesmo envio, a primeira vence.
      </p>
      <div className="flex items-start gap-3 overflow-x-auto pb-2">
        {stages.map((stage) => {
          const rules = automations.filter((a) => originOf(a) === stage.id);
          return (
            <div key={stage.id} className="w-64 shrink-0 space-y-2 rounded-lg border border-border bg-muted/40 p-2">
              <p className="text-xs font-medium">
                {stage.name} <span className="text-muted-foreground">({rules.length})</span>
              </p>
              {rules.length === 0 && <p className="text-[11px] text-muted-foreground">Nenhuma regra nesta etapa.</p>}
              {rules.map((a, index) => (
                <div key={a.id} className={"space-y-1.5 rounded-md border border-border bg-card p-2 shadow-sm " + (a.enabled ? "" : "opacity-60")}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium">{a.name}</p>
                    {!a.enabled && <span className="shrink-0 text-[10px] text-muted-foreground">desligada</span>}
                  </div>
                  <p className="text-[11px] text-muted-foreground">{describe(a)}</p>
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" aria-label="Subir regra" className={buttonClass} disabled={busy || index === 0} onClick={() => move(stage.id, rules, index, -1)}>
                      ↑
                    </button>
                    <button type="button" aria-label="Descer regra" className={buttonClass} disabled={busy || index === rules.length - 1} onClick={() => move(stage.id, rules, index, 1)}>
                      ↓
                    </button>
                    <SimulatePanel automationId={a.id} cases={cases} />
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Testa a regra sobre um caso aberto. Não grava nada. */
function SimulatePanel({ automationId, cases }: { automationId: string; cases: MapCase[] }) {
  const [open, setOpen] = useState(false);
  const [caseId, setCaseId] = useState(cases[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SimResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function simulate() {
    setPending(true);
    setError(null);
    const res = await simulateAutomationAction({ automationId, caseId });
    setPending(false);
    if (!res.ok) {
      setResult(null);
      return setError(res.error);
    }
    setResult(res.data as SimResult);
  }

  if (!open) {
    return (
      <button type="button" aria-label="Testar regra" className={buttonClass} onClick={() => setOpen(true)}>
        Testar
      </button>
    );
  }

  return (
    <div className="w-full space-y-1.5 rounded-md border border-dashed border-border p-2">
      {cases.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">Não há casos abertos para testar.</p>
      ) : (
        <>
          <label className="block text-[11px]">
            Caso
            <select className="mt-0.5 w-full rounded-md border border-input bg-card px-2 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={caseId} onChange={(e) => { setCaseId(e.target.value); setResult(null); }}>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {(c.identifier ?? "caso sem identificação") + " · " + c.stageName}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-1">
            <button type="button" className={buttonClass} disabled={pending || !caseId} onClick={simulate}>
              {pending ? "Simulando…" : "Simular"}
            </button>
            <button type="button" className={buttonClass} onClick={() => setOpen(false)}>
              Fechar
            </button>
          </div>
        </>
      )}
      {error && <p className="text-[11px] text-destructive">{error}</p>}
      {result && (
        <div className="space-y-0.5 text-[11px]">
          <p>
            {result.fires ? "Dispara" : "Não dispara"}: {result.trigger}
          </p>
          {result.conditions && (
            <ul className="space-y-0.5">
              {result.conditions.map((c, i) => (
                <li key={i}>
                  <span aria-hidden>{c.matched ? "✓" : "✗"}</span> {c.label}: {c.matched ? "bateu" : "não bateu"}
                </li>
              ))}
            </ul>
          )}
          {result.fires && (
            <p>
              <span className="font-medium">{OUTCOME_LABEL[result.outcome]}.</span> {result.detail}
            </p>
          )}
          {!result.enabled && <p className="text-muted-foreground">Regra desligada: mostra o que aconteceria se ela estivesse ligada.</p>}
          <p className="text-muted-foreground">A simulação não grava nada.</p>
        </div>
      )}
    </div>
  );
}
