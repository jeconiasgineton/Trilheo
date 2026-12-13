"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { markNotificationsReadAction } from "@/lib/modules/workflow/actions";

export const FLAG_DOT: Record<string, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  green: "bg-emerald-500",
  blue: "bg-blue-500",
};

type StageView = {
  id: string;
  name: string;
  order: number;
  color: string | null;
  forms: { templateId: string; required: boolean; template: { title: string } }[];
  cases: { id: string; identifier: string | null; createdAt: Date; updatedAt: Date; flagColor: string | null }[];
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
  notifications,
  unreadCount,
}: {
  orgSlug: string;
  workflowId: string;
  stages: StageView[];
  completedCount: number;
  canSubmit: boolean;
  notifications: { id: string; message: string; createdAt: Date; caseId: string; identifier: string | null; read: boolean }[];
  unreadCount: number;
}) {
  const router = useRouter();
  const [markingRead, setMarkingRead] = useState(false);
  async function markAllRead() {
    setMarkingRead(true);
    await markNotificationsReadAction(workflowId);
    setMarkingRead(false);
    router.refresh();
  }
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

      {notifications.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Avisos {unreadCount > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground">{unreadCount} novo(s)</span>}
            </h2>
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={markingRead}
                onClick={markAllRead}
                className="text-xs text-primary hover:underline disabled:opacity-50"
              >
                Marcar como lidos
              </button>
            )}
          </div>
          <ul className="space-y-1 text-xs">
            {notifications.map((n) => (
              <li key={n.id} className={n.read ? "text-muted-foreground" : "font-medium"}>
                {!n.read && <span aria-label="não lido" className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle" />}
                <Link href={`/${orgSlug}/workflows/${workflowId}/cases/${n.caseId}`} className="hover:underline">
                  {n.message}
                </Link>
                <span className="ml-2 text-muted-foreground">{new Date(n.createdAt).toLocaleString("pt-BR")}</span>
              </li>
            ))}
          </ul>
        </section>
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
                    <span className="flex items-center gap-2 font-medium">
                      {c.flagColor && <span className={`inline-block h-2.5 w-2.5 rounded-full ${FLAG_DOT[c.flagColor] ?? "bg-muted-foreground"}`} />}
                      {c.identifier ?? "Sem identificação"}
                    </span>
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
