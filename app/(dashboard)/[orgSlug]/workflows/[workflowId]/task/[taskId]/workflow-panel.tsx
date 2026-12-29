"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { completeCaseAction, moveCaseAction } from "@/lib/modules/workflow/actions";

const FLAG_DOT: Record<string, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  green: "bg-emerald-500",
  blue: "bg-blue-500",
};

const RESULT_LABEL: Record<string, string> = { ok: "executada", blocked: "bloqueada", skipped: "ignorada", error: "erro" };

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

export type CaseView = {
  task: {
    id: string;
    identifier: string | null;
    createdAt: Date;
    completedAt: Date | null;
    phaseId: string;
    flagColor: string | null;
  };
  runs: {
    id: string;
    result: string;
    detail: string | null;
    triggeredBy: string;
    createdAt: Date;
    automation: { name: string };
  }[];
  workflow: { id: string; name: string; allowBackward: boolean; allowSkipStages: boolean; allowReopen: boolean };
  stages: {
    id: string;
    name: string;
    status: "current" | "visited" | "pending";
    forms: { templateId: string; title: string; required: boolean; done: boolean | null }[];
    missing: string[];
  }[];
  canGoNext: boolean;
  moves: { targetStageId: string; targetName: string; kind: "forward" | "skip" | "backward" | "reopen"; blockedBy: string[] }[];
  complete: { available: boolean; blockedBy: string[] };
  submissions: { id: string; templateId: string; stageId: string | null; createdAt: Date; template: { title: string } }[];
  transitions: {
    id: string;
    fromStageId: string | null;
    toStageId: string;
    skipped: boolean;
    reopened: boolean;
    createdAt: Date;
  }[];
};

const MOVE_LABEL: Record<CaseView["moves"][number]["kind"], string> = {
  forward: "Avançar para",
  skip: "Pular para",
  backward: "Voltar para",
  reopen: "Reabrir em",
};

const fmt = (d: Date | string) => new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Painel do workflow dentro da tarefa: etapas, formulários, movimentação, histórico e automações. */
export function WorkflowPanel({ orgSlug, view }: { orgSlug: string; view: CaseView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stageName = new Map(view.stages.map((s) => [s.id, s.name]));
  const closed = view.task.completedAt !== null;
  const current = view.stages.find((s) => s.status === "current");
  const base = `/${orgSlug}/workflows/${view.workflow.id}/task/${view.task.id}`;

  async function run(fn: () => Promise<Result>) {
    setBusy(true);
    setError(null);
    const result = await fn();
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          {view.task.flagColor && (
            <span className={`inline-block h-3 w-3 rounded-full ${FLAG_DOT[view.task.flagColor] ?? "bg-muted-foreground"}`} />
          )}
          {view.task.identifier ?? "Caso sem identificação"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {closed ? `Concluído em ${fmt(view.task.completedAt!)}` : `Etapa atual: ${current?.name ?? "—"}`}
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Etapas</h2>
        {view.stages.map((stage) => (
          <div
            key={stage.id}
            className={`space-y-2 rounded-lg border p-3 ${stage.status === "current" ? "border-primary" : "border-border"}`}
          >
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">{stage.name}</span>
              <span className="text-xs text-muted-foreground">
                {stage.status === "current" ? "atual" : stage.status === "visited" ? "passou" : "pendente"}
              </span>
            </div>
            <ul className="space-y-1">
              {stage.forms.map((f) => (
                <li key={f.templateId} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {f.title}
                    <span className="ml-1 text-xs text-muted-foreground">
                      {f.required ? (f.done ? "· feito" : "· obrigatório pendente") : "· opcional"}
                    </span>
                  </span>
                  {stage.status === "current" && !closed && (
                    <Link
                      href={`${base}/fill/${f.templateId}`}
                      className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                    >
                      Preencher
                    </Link>
                  )}
                </li>
              ))}
              {stage.forms.length === 0 && <li className="text-xs text-muted-foreground">Sem formulários nesta etapa.</li>}
            </ul>
          </div>
        ))}
      </section>

      {!closed && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold tracking-tight">Movimentar</h2>
          {view.moves.length === 0 && <p className="text-sm text-muted-foreground">Nenhum movimento disponível para você.</p>}
          <div className="flex flex-wrap gap-2">
            {view.moves.map((m) => {
              const blocked = m.blockedBy.length > 0;
              return (
                <button
                  key={m.targetStageId}
                  type="button"
                  disabled={busy || blocked}
                  title={blocked ? `Falta: ${m.blockedBy.join(", ")}` : undefined}
                  onClick={() => run(() => moveCaseAction({ taskId: view.task.id, targetStageId: m.targetStageId }) as Promise<Result>)}
                  className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
                >
                  {MOVE_LABEL[m.kind]} {m.targetName}
                </button>
              );
            })}
          </div>
          {view.moves.some((m) => m.blockedBy.length > 0) && (
            <p className="text-xs text-muted-foreground">
              Preencha os formulários obrigatórios da etapa atual para avançar.
            </p>
          )}
          {view.complete.available && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => completeCaseAction({ taskId: view.task.id }) as Promise<Result>)}
              className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              Concluir caso
            </button>
          )}
          {!view.complete.available && view.complete.blockedBy.length > 0 && (
            <p className="text-xs text-muted-foreground">Para concluir, falta: {view.complete.blockedBy.join(", ")}.</p>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-base font-semibold tracking-tight">Histórico de envios</h2>
        {view.submissions.length === 0 && <p className="text-sm text-muted-foreground">Nenhum envio ainda.</p>}
        <ul className="space-y-1 text-sm">
          {view.submissions.map((s) => (
            <li key={s.id}>
              {s.template.title}
              <span className="ml-2 text-xs text-muted-foreground">{fmt(s.createdAt)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold tracking-tight">Automações</h2>
        {view.runs.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma automação executou neste caso.</p>}
        <ul className="space-y-1 text-sm">
          {view.runs.map((r) => (
            <li key={r.id}>
              <span className="font-medium">{r.automation.name}</span>{" "}
              <span className="text-xs text-muted-foreground">
                · {RESULT_LABEL[r.result] ?? r.result}
                {r.detail ? ` — ${r.detail}` : ""} · {fmt(r.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold tracking-tight">Movimentações</h2>
        <ul className="space-y-1 text-sm">
          {view.transitions.map((t) => (
            <li key={t.id}>
              {t.fromStageId ? stageName.get(t.fromStageId) ?? "—" : "Início"} → {stageName.get(t.toStageId) ?? "—"}
              {t.skipped && <span className="ml-2 text-xs text-muted-foreground">(etapas puladas)</span>}
              {t.reopened && <span className="ml-2 text-xs text-muted-foreground">(reaberto)</span>}
              <span className="ml-2 text-xs text-muted-foreground">{fmt(t.createdAt)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
