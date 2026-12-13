import { addDays } from "./recurrence";

/**
 * Arrastar barras no Gantt (fase 9). Puro: converte o deslocamento do ponteiro
 * em dias de calendário e calcula as novas datas. Datas em chaves "AAAA-MM-DD".
 */

export type KeyRange = { startKey: string; endKey: string };
export type Edge = { from: string; to: string };

/** Quantos dias o deslocamento em pixels representa, arredondado ao dia mais próximo. */
export function deltaDaysFromPixels(dx: number, dayWidth: number): number {
  if (!Number.isFinite(dx) || dayWidth <= 0) return 0;
  return Math.round(dx / dayWidth);
}

/** Move a barra inteira: início e fim recebem o mesmo deslocamento. */
export function shiftRange(range: KeyRange, delta: number): KeyRange {
  return { startKey: addDays(range.startKey, delta), endKey: addDays(range.endKey, delta) };
}

/**
 * Altera só uma borda. Não deixa a barra inverter: o início nunca passa do fim
 * e o fim nunca fica antes do início (encosta no outro lado).
 */
export function resizeRange(range: KeyRange, edge: "start" | "end", delta: number): KeyRange {
  if (edge === "start") {
    const next = addDays(range.startKey, delta);
    return { startKey: next > range.endKey ? range.endKey : next, endKey: range.endKey };
  }
  const next = addDays(range.endKey, delta);
  return { startKey: range.startKey, endKey: next < range.startKey ? range.startKey : next };
}

/** Sucessoras diretas e indiretas de uma tarefa (sem ela mesma, sem repetir, sem travar em ciclo). */
export function downstreamOf(id: string, edges: Edge[]): string[] {
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  const seen = new Set<string>([id]);
  const order: string[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const to of next.get(current) ?? []) {
      if (seen.has(to)) continue;
      seen.add(to);
      order.push(to);
      queue.push(to);
    }
  }
  return order;
}
