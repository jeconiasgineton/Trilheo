"use client";

import Link from "next/link";
import { useState } from "react";

type StageView = {
  id: string;
  name: string;
  order: number;
  color: string | null;
  forms: { templateId: string; required: boolean; template: { title: string } }[];
  cases: { id: string; identifier: string | null; createdAt: Date; updatedAt: Date }[];
};

/**
 * Quadro do workflow: uma coluna por etapa, com os casos abertos em cada
 * uma. Iniciar um caso usa um formulário da primeira etapa.
 */
export function BoardClient({
  orgSlug,
  workflowId,
  stages,
  completedCount,
  canSubmit,
}: {
  orgSlug: string;
  workflowId: string;
  stages: StageView[];
  completedCount: number;
  canSubmit: boolean;
}) {
  const first = stages[0];
  const startForms = first?.forms ?? [];
  const [startTemplate, setStartTemplate] = useState(startForms[0]?.templateId ?? "");

  return (
    <div className="space-y-4">
      {canSubmit && startForms.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
          <span className="text-muted-foreground">Novo caso pela primeira etapa:</span>
          <select
            className="rounded-md border border-input bg-background px-2 py-1"
            value={startTemplate}
            onChange={(e) => setStartTemplate(e.target.value)}
          >
            {startForms.map((f) => (
              <option key={f.templateId} value={f.templateId}>
                {f.template.title}
              </option>
            ))}
          </select>
          <Link
            href={`/${orgSlug}/workflows/${workflowId}/novo/${startTemplate}`}
            className="rounded-md bg-primary px-3 py-1 text-primary-foreground hover:opacity-90"
          >
            Iniciar caso
          </Link>
        </div>
      )}
      {canSubmit && startForms.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhum formulário disponível para iniciar casos nesta primeira etapa.
        </p>
      )}

      <div className="flex gap-3 overflow-x-auto pb-2">
        {stages.map((stage) => (
          <section key={stage.id} className="w-64 shrink-0 space-y-2 rounded-lg bg-muted/40 p-3">
            <header className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{stage.name}</h2>
              <span className="text-xs text-muted-foreground">{stage.cases.length}</span>
            </header>
            {stage.forms.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {stage.forms.map((f) => `${f.template.title}${f.required ? "" : " (opcional)"}`).join(" · ")}
              </p>
            )}
            <ul className="space-y-2">
              {stage.cases.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/${orgSlug}/workflows/${workflowId}/cases/${c.id}`}
                    className="block rounded-md border border-border bg-card px-3 py-2 text-sm hover:bg-muted"
                  >
                    <span className="font-medium">{c.identifier ?? "Sem identificação"}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      aberto em {new Date(c.createdAt).toLocaleDateString("pt-BR")}
                    </span>
                  </Link>
                </li>
              ))}
              {stage.cases.length === 0 && <li className="text-xs text-muted-foreground">Nenhum caso aqui.</li>}
            </ul>
          </section>
        ))}
      </div>

      <p className="text-xs text-muted-foreground">Casos concluídos: {completedCount}</p>
    </div>
  );
}
