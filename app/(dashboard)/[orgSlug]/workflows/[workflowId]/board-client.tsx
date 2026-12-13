"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PhaseBoard, type BoardItem } from "@/components/shared/phase-board";
import { markNotificationsReadAction, moveCaseAction } from "@/lib/modules/workflow/actions";

export const FLAG_DOT: Record<string, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  green: "bg-emerald-500",
  blue: "bg-blue-500",
};

const FLAG_TEXT: Record<string, string> = {
  red: "Alerta vermelho",
  amber: "Alerta âmbar",
  green: "Alerta verde",
  blue: "Alerta azul",
};

const FLAG_PILL: Record<string, string> = {
  red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
};

type CaseView = {
  id: string;
  identifier: string | null;
  createdAt: Date;
  updatedAt: Date;
  flagColor: string | null;
  stalledDays: number;
};

type StageView = {
  id: string;
  name: string;
  order: number;
  color: string | null;
  forms: { templateId: string; required: boolean; template: { title: string } }[];
  cases: CaseView[];
};

/** Caso no quadro: a coluna é a etapa atual. */
type BoardCase = CaseView & BoardItem;

function stalledText(days: number): string {
  if (days === 0) return "parado há menos de 1 dia";
  return `parado há ${days} dia${days === 1 ? "" : "s"}`;
}

/** Etiqueta de alerta com texto: a cor sozinha não basta para identificar o estado. */
function FlagPill({ color }: { color: string }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${FLAG_PILL[color] ?? "bg-muted text-muted-foreground"}`}>
      {FLAG_TEXT[color] ?? "Alerta"}
    </span>
  );
}

/** Visão de lista: um grupo por etapa, uma linha por caso. Pensada para celular. */
function CaseList({ orgSlug, workflowId, stages }: { orgSlug: string; workflowId: string; stages: StageView[] }) {
  return (
    <div className="space-y-4">
      {stages.map((stage) => (
        <section key={stage.id} className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {stage.color && <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: stage.color }} />}
            {stage.name}
            <span className="text-xs font-normal text-muted-foreground">({stage.cases.length})</span>
          </h2>
          {stage.cases.length === 0 && <p className="text-xs text-muted-foreground">Nenhum caso nesta etapa.</p>}
          <ul className="divide-y divide-border rounded-lg border border-border">
            {stage.cases.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/${orgSlug}/workflows/${workflowId}/cases/${c.id}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-muted"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.identifier ?? "Sem identificação"}</span>
                    <span className="block text-[11px] text-muted-foreground">{stalledText(c.stalledDays)}</span>
                  </span>
                  {c.flagColor && <FlagPill color={c.flagColor} />}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const TIP_KEY = (workflowId: string) => `workflow-board-tip-dismissed:${workflowId}`;

/**
 * Quadro do workflow: uma coluna por etapa, com os casos abertos em cada
 * uma. No celular, a visão padrão é a lista; o quadro continua disponível.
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
  const [startOpen, setStartOpen] = useState(false);

  // Visão: lista no celular por padrão; no desktop o quadro é sempre exibido.
  const [view, setView] = useState<"quadro" | "lista">("lista");

  // Dica de primeiro uso: começa oculta para não piscar; a dispensa fica no navegador.
  const openCases = stages.reduce((n, s) => n + s.cases.length, 0);
  const [tipHidden, setTipHidden] = useState(true);
  useEffect(() => {
    try {
      setTipHidden(localStorage.getItem(TIP_KEY(workflowId)) === "1");
    } catch {
      setTipHidden(false);
    }
  }, [workflowId]);
  function dismissTip() {
    setTipHidden(true);
    try {
      localStorage.setItem(TIP_KEY(workflowId), "1");
    } catch {
      // Sem armazenamento disponível, a dica reaparece na próxima visita.
    }
  }
  const showTip = !tipHidden && openCases === 0 && completedCount === 0;

  const stageById = new Map(stages.map((s) => [s.id, s]));
  const boardCases: BoardCase[] = stages.flatMap((s) => s.cases.map((c) => ({ ...c, columnId: s.id })));
  const [moveError, setMoveError] = useState<string | null>(null);

  /** O servidor aplica as regras da etapa (ordem, pendências de formulário); a tela só mostra o motivo. */
  async function moveCase(caseId: string, targetStageId: string) {
    setMoveError(null);
    const result = (await moveCaseAction({ caseId, targetStageId })) as { ok: boolean; error?: string };
    if (!result.ok) {
      setMoveError(result.error ?? "Não foi possível mover o caso.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Casos</h2>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Visualização" className="inline-flex overflow-hidden rounded-md border border-input text-xs md:hidden">
            <button
              type="button"
              aria-pressed={view === "quadro"}
              onClick={() => setView("quadro")}
              className={`px-2.5 py-1.5 ${view === "quadro" ? "bg-primary text-primary-foreground" : "bg-background"}`}
            >
              Quadro
            </button>
            <button
              type="button"
              aria-pressed={view === "lista"}
              onClick={() => setView("lista")}
              className={`px-2.5 py-1.5 ${view === "lista" ? "bg-primary text-primary-foreground" : "bg-background"}`}
            >
              Lista
            </button>
          </div>
          {canSubmit && startForms.length > 0 && (
            <button
              type="button"
              aria-expanded={startOpen}
              onClick={() => setStartOpen((v) => !v)}
              className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground hover:opacity-90"
            >
              + Novo caso
            </button>
          )}
        </div>
      </div>

      {canSubmit && startOpen && startForms.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
          <span className="text-muted-foreground">Iniciar pela primeira etapa com o formulário:</span>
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

      {showTip && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-dashed border-border p-3 text-sm">
          <p>
            Este workflow ainda não tem casos.{" "}
            {canSubmit && startForms.length > 0
              ? "Use “+ Novo caso” para abrir o primeiro."
              : "Um caso aparece aqui quando entra na primeira etapa."}
          </p>
          <button type="button" onClick={dismissTip} className="shrink-0 text-xs text-primary hover:underline">
            Entendi
          </button>
        </div>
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

      {moveError && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {moveError}
        </p>
      )}

      <div className={view === "lista" ? "hidden md:block" : "block"}>
        <PhaseBoard
          columns={stages.map((s) => ({ id: s.id, name: s.name, color: s.color }))}
          items={boardCases}
          renderCard={(c) => (
            <>
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium">{c.identifier ?? "Sem identificação"}</span>
                {c.flagColor && <FlagPill color={c.flagColor} />}
              </span>
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {stalledText(c.stalledDays)} · aberto em {new Date(c.createdAt).toLocaleDateString("pt-BR")}
              </span>
            </>
          )}
          onMove={moveCase}
          onOpen={(c) => router.push(`/${orgSlug}/workflows/${workflowId}/cases/${c.id}`)}
          columnNote={(column) => {
            const forms = stageById.get(column.id)?.forms ?? [];
            if (forms.length === 0) return null;
            return forms.map((f) => `${f.template.title}${f.required ? "" : " (opcional)"}`).join(" · ");
          }}
          emptyText="Nenhum caso nesta etapa. Os casos aparecem aqui quando chegam a ela."
        />
      </div>

      <div className={view === "lista" ? "md:hidden" : "hidden"}>
        <CaseList orgSlug={orgSlug} workflowId={workflowId} stages={stages} />
      </div>

      <p className="text-xs text-muted-foreground">Casos concluídos: {completedCount}</p>
    </div>
  );
}
