"use client";

import { IDEA_SOURCE_LABELS, type IdeaSource } from "@/lib/modules/innovation";
import { PhaseBoard, type BoardColumn } from "@/components/shared/phase-board";

export type IdeaItem = {
  id: string;
  title: string;
  description: string | null;
  source: string;
  authorId: string | null;
  author: { id: string; name: string | null; email: string } | null;
  submitterName?: string | null;
  gutGravity?: number | null;
  gutUrgency?: number | null;
  gutTrend?: number | null;
  gutScore?: number | null;
};

export type StageColumn = {
  stage: {
    id: string;
    name: string;
    color: string | null;
    isFinal: boolean;
    stageType: string;
  };
  ideas: IdeaItem[];
};

/**
 * Badge de origem colorido por fonte. Classes literais (não dinâmicas)
 * para o purge do Tailwind encontrar. Mapa por chave de source.
 */
const SOURCE_STYLES: Record<string, string> = {
  MANUAL: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  QR: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
  FORM: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
};

const SOURCE_DOT: Record<string, string> = {
  MANUAL: "bg-slate-400",
  QR: "bg-indigo-500",
  FORM: "bg-emerald-500",
};

function SourceBadge({ source }: { source: string }) {
  const label = IDEA_SOURCE_LABELS[source as IdeaSource] ?? source;
  const styles = SOURCE_STYLES[source] ?? "bg-muted text-muted-foreground";
  const dot = SOURCE_DOT[source] ?? "bg-muted-foreground";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${styles}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** Iniciais do autor (ou de quem enviou pelo formulário público) para o avatar. */
function initialsOf(name: string | null | undefined) {
  const base = name?.trim() || "?";
  const parts = base.split(/[\s@]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/** Nome de exibição: autor logado > nome informado no formulário público > "Anônimo". */
function displayName(idea: IdeaItem): string {
  if (idea.author) return idea.author.name?.trim() || idea.author.email.split("@")[0];
  return idea.submitterName?.trim() || "Anônimo";
}

/** Badge do score GUT (Gravidade×Urgência×Tendência), só aparece se a ideia já foi pontuada. */
function GutBadge({ idea }: { idea: IdeaItem }) {
  if (idea.gutScore == null) return null;
  return (
    <span
      className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300"
      title={`Gravidade ${idea.gutGravity} · Urgência ${idea.gutUrgency} · Tendência ${idea.gutTrend}`}
    >
      GUT {idea.gutScore}
    </span>
  );
}

function IdeaCardContent({
  idea,
  isOwn,
  canDelete,
  onDelete,
}: {
  idea: IdeaItem;
  isOwn: boolean;
  canDelete: boolean;
  onDelete: (idea: IdeaItem) => void;
}) {
  return (
    <>
      <p className="text-sm font-medium leading-snug">{idea.title}</p>
      {idea.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{idea.description}</p>}
      <div className="mt-2.5 flex items-center gap-2">
        <SourceBadge source={idea.source} />
        <GutBadge idea={idea} />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
            {initialsOf(displayName(idea))}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {displayName(idea)}
            {isOwn && <span className="ml-1 text-[10px] font-normal text-primary/70">(você)</span>}
          </span>
        </div>
        {(canDelete || isOwn) && (
          <button
            type="button"
            className="shrink-0 text-xs text-destructive opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(idea);
            }}
          >
            Excluir
          </button>
        )}
      </div>
    </>
  );
}

/**
 * Kanban de ideias por estágio do pipeline, sobre o quadro de fases compartilhado.
 * Arrastar uma ideia para outra coluna move seu `pipelineStageId` (moveIdeaAction).
 * A regra de estágio final é validada no service; o board-client mostra o erro retornado.
 */
export function IdeaKanban({
  columns,
  onMove,
  onEdit,
  onDelete,
  canEdit,
  canDelete,
  currentUserId,
}: {
  columns: StageColumn[];
  onMove: (ideaId: string, targetStageId: string) => void;
  onEdit: (idea: IdeaItem) => void;
  onDelete: (idea: IdeaItem) => void;
  canEdit: boolean;
  canDelete: boolean;
  currentUserId: string;
}) {
  const boardColumns: BoardColumn[] = columns.map((c) => ({
    id: c.stage.id,
    name: c.stage.name,
    color: c.stage.color ?? "#94a3b8",
  }));
  const items = columns.flatMap((c) => c.ideas.map((idea) => ({ ...idea, columnId: c.stage.id })));
  const finalStages = new Set(columns.filter((c) => c.stage.isFinal).map((c) => c.stage.id));

  return (
    <PhaseBoard
      columns={boardColumns}
      items={items}
      renderCard={(idea) => (
        <IdeaCardContent
          idea={idea}
          isOwn={idea.authorId === currentUserId}
          canDelete={canDelete}
          onDelete={onDelete}
        />
      )}
      onMove={onMove}
      onOpen={canEdit ? (idea) => onEdit(idea) : undefined}
      columnHeader={(column) =>
        finalStages.has(column.id) ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">final</span>
        ) : null
      }
      emptyText="Solte ideias aqui"
    />
  );
}
