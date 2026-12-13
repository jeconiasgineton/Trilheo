const DAY_MS = 86_400_000;

/**
 * Dias inteiros desde a última movimentação do caso (ou da criação, se nunca
 * foi movido). Nunca negativo: relógio à frente não gera valor inválido.
 */
export function daysSince(since: Date, now: number): number {
  return Math.max(0, Math.floor((now - since.getTime()) / DAY_MS));
}
