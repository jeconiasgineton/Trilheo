"use client";

import { useState, type ReactNode } from "react";
import {
  type CollisionDetection,
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";

/**
 * Quadro de fases compartilhado (tarefas, ideias e workflows). Cada coluna é uma
 * fase; cada cartão é um item (tarefa, ideia ou caso) que pertence a uma coluna.
 * Arrastar para outra coluna chama `onMove`; o cálculo de destino fica aqui.
 */
export type BoardColumn = { id: string; name: string; color?: string | null };
export type BoardItem = { id: string; columnId: string };

/**
 * Coluna sob o ponteiro tem prioridade; sem ponteiro sobre uma coluna, usa a mais próxima.
 * Comparar retângulos sozinho pode escolher a coluna vizinha quando há colunas fora da tela.
 */
const columnUnderPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : closestCorners(args);
};

/** Destino de um arraste, ou null quando o cartão caiu na mesma coluna ou fora do quadro. */
export function dropTarget(
  activeId: string,
  overId: string | null,
  items: BoardItem[],
): { itemId: string; columnId: string } | null {
  if (!overId || !activeId.startsWith("item:")) return null;
  const itemId = activeId.slice(5);
  const item = items.find((i) => i.id === itemId);
  if (!item) return null;
  let columnId: string | null = null;
  if (overId.startsWith("column:")) {
    columnId = overId.slice(7);
  } else if (overId.startsWith("item:")) {
    columnId = items.find((i) => i.id === overId.slice(5))?.columnId ?? null;
  }
  if (!columnId || columnId === item.columnId) return null;
  return { itemId, columnId };
}

function DraggableCard<T extends BoardItem>({
  item,
  renderCard,
  onOpen,
}: {
  item: T;
  renderCard: (item: T) => ReactNode;
  onOpen?: (item: T) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `item:${item.id}`,
  });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners} className={isDragging ? "opacity-40" : ""}>
      <div
        className={`group trilheo-kanban-card cursor-grab rounded-lg border border-border bg-card p-3 shadow-sm transition active:cursor-grabbing hover:border-primary/50 hover:shadow-md ${isDragging ? "ring-2 ring-primary/60" : ""}`}
        onClick={() => onOpen?.(item)}
      >
        {renderCard(item)}
      </div>
    </div>
  );
}

function Column<T extends BoardItem>({
  column,
  items,
  renderCard,
  onOpen,
  header,
  note,
  emptyText,
}: {
  column: BoardColumn;
  items: T[];
  renderCard: (item: T) => ReactNode;
  onOpen?: (item: T) => void;
  header?: ReactNode;
  note?: ReactNode;
  emptyText: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `column:${column.id}` });
  return (
    <div className="flex w-72 shrink-0 flex-col">
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          {column.color && (
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: column.color }} aria-hidden />
          )}
          <span className="truncate">{column.name}</span>
        </h3>
        <div className="flex items-center gap-1">
          {header}
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">
            {items.length}
          </span>
        </div>
      </div>
      {note && <div className="mb-2 px-0.5 text-[11px] text-muted-foreground">{note}</div>}
      <div
        ref={setNodeRef}
        className={`flex min-h-[140px] flex-1 flex-col gap-2 rounded-lg border p-2 transition-colors ${isOver ? "border-primary bg-accent trilheo-drop-over" : "border-border bg-muted/60"}`}
      >
        {items.map((item) => (
          <DraggableCard key={item.id} item={item} renderCard={renderCard} onOpen={onOpen} />
        ))}
        {items.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted-foreground">{emptyText}</p>}
      </div>
    </div>
  );
}

export function PhaseBoard<T extends BoardItem>({
  columns,
  items,
  renderCard,
  onMove,
  onOpen,
  columnHeader,
  columnNote,
  emptyText = "Solte itens aqui",
}: {
  columns: BoardColumn[];
  items: T[];
  renderCard: (item: T) => ReactNode;
  onMove: (itemId: string, columnId: string) => void;
  onOpen?: (item: T) => void;
  columnHeader?: (column: BoardColumn) => ReactNode;
  /** Linha de apoio abaixo do título da coluna (ex.: formulários da etapa). */
  columnNote?: (column: BoardColumn) => ReactNode;
  emptyText?: string;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensor = useSensor(PointerSensor, { activationConstraint: { distance: 8 } });

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const target = dropTarget(String(e.active.id), e.over ? String(e.over.id) : null, items);
    if (target) onMove(target.itemId, target.columnId);
  }

  const activeItem = activeId ? items.find((i) => `item:${i.id}` === activeId) ?? null : null;

  return (
    <DndContext
      sensors={[sensor]}
      collisionDetection={columnUnderPointer}
      // As colunas mudam de posição quando fases são criadas, movidas ou excluídas:
      // medir de novo durante o arraste evita escolher uma coluna pela posição antiga.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div className="flex gap-4 overflow-x-auto pb-2">
        {columns.map((column) => (
          <Column
            key={column.id}
            column={column}
            items={items.filter((i) => i.columnId === column.id)}
            renderCard={renderCard}
            onOpen={onOpen}
            header={columnHeader?.(column)}
            note={columnNote?.(column)}
            emptyText={emptyText}
          />
        ))}
      </div>
      <DragOverlay>{activeItem ? <div className="w-72 rounded-lg border border-border bg-card p-3 shadow-md">{renderCard(activeItem)}</div> : null}</DragOverlay>
    </DndContext>
  );
}
