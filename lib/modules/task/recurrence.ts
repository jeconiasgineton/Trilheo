/**
 * Regra de recorrência de tarefa (fase 7). Puro: só calcula datas de
 * calendário sobre chaves "AAAA-MM-DD". A Task guarda a data como meia-noite
 * UTC do dia escolhido (ver task-dialog), então a chave é o dia UTC.
 *
 * Regras:
 * - DAILY: todo dia seguinte.
 * - WEEKLY: no dia da semana escolhido (0 = domingo … 6 = sábado). Sem
 *   dia escolhido, usa o dia da semana da ocorrência concluída.
 * - MONTHLY: no dia do mês escolhido, com ajuste ao último dia nos meses
 *   mais curtos. A âncora é sempre o dia escolhido, não o dia já ajustado:
 *   dia 31 gera 28/02 e depois 31/03.
 */

export const RECURRENCE_FREQS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export type RecurrenceRule = {
  freq: RecurrenceFreq;
  weekday?: number;
  monthDay?: number;
  paused?: boolean;
};

export const RECURRENCE_FREQ_LABELS: Record<RecurrenceFreq, string> = {
  DAILY: "Diariamente",
  WEEKLY: "Semanalmente",
  MONTHLY: "Mensalmente",
};

export const WEEKDAY_LABELS = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
] as const;

const DAY_MS = 86_400_000;

/** Valida o JSON guardado no banco. Valor inválido vira null (sem recorrência). */
export function parseRecurrenceRule(value: unknown): RecurrenceRule | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.freq !== "string" || !(RECURRENCE_FREQS as readonly string[]).includes(v.freq)) return null;
  const rule: RecurrenceRule = { freq: v.freq as RecurrenceFreq };
  if (v.freq === "WEEKLY" && v.weekday !== undefined) {
    if (!Number.isInteger(v.weekday) || (v.weekday as number) < 0 || (v.weekday as number) > 6) return null;
    rule.weekday = v.weekday as number;
  }
  if (v.freq === "MONTHLY" && v.monthDay !== undefined) {
    if (!Number.isInteger(v.monthDay) || (v.monthDay as number) < 1 || (v.monthDay as number) > 31) return null;
    rule.monthDay = v.monthDay as number;
  }
  if (v.paused === true) rule.paused = true;
  return rule;
}

export function daysInMonth(year: number, month: number): number {
  // month: 1..12. Dia 0 do mês seguinte é o último dia do mês.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Chave "AAAA-MM-DD" do dia UTC de uma data gravada. */
export function utcKeyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Soma `n` dias a uma chave de calendário (aritmética UTC, sem fuso). */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Dias entre duas chaves (b − a). */
export function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / DAY_MS);
}

/**
 * Próxima ocorrência estritamente depois de `fromKey`.
 */
export function nextOccurrenceKey(rule: RecurrenceRule, fromKey: string): string {
  if (rule.freq === "DAILY") return addDays(fromKey, 1);

  if (rule.freq === "WEEKLY") {
    const target = rule.weekday ?? new Date(`${fromKey}T00:00:00Z`).getUTCDay();
    let key = addDays(fromKey, 1);
    for (let i = 0; i < 7; i++) {
      if (new Date(`${key}T00:00:00Z`).getUTCDay() === target) return key;
      key = addDays(key, 1);
    }
    return key; // inalcançável: 7 dias cobrem todos os dias da semana
  }

  // MONTHLY
  const [y, m, d] = fromKey.split("-").map(Number);
  const anchor = rule.monthDay ?? d;
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  const day = Math.min(anchor, daysInMonth(nextYear, nextMonth));
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Descrição curta para a interface, ex.: "Mensalmente, dia 31". */
export function describeRecurrence(rule: RecurrenceRule): string {
  const base = RECURRENCE_FREQ_LABELS[rule.freq];
  const detail =
    rule.freq === "WEEKLY" && rule.weekday !== undefined
      ? `, ${WEEKDAY_LABELS[rule.weekday].toLowerCase()}`
      : rule.freq === "MONTHLY" && rule.monthDay !== undefined
        ? `, dia ${rule.monthDay}`
        : "";
  return `${base}${detail}${rule.paused ? " (pausada)" : ""}`;
}
