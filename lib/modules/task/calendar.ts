/**
 * Calendário de tarefas (fase 3 do plano de melhorias) — lógica pura.
 *
 * Nada aqui toca no banco nem no DOM. A visão deriva datas de `startDate`
 * e `dueDate` da própria tarefa, sem copiar dados.
 *
 * Convenções:
 * - Dias são chaves "YYYY-MM-DD" no fuso local do navegador, o mesmo critério
 *   do Gantt. Por isso `dayKey` usa os getters locais.
 * - As semanas começam na segunda-feira, como as colunas do Gantt.
 * - Aritmética de dias é feita em UTC sobre as chaves, para não depender do
 *   horário de verão.
 */

export type CalendarTaskInput = {
  id: string;
  startDate: string | Date | null;
  dueDate: string | Date | null;
  isMilestone: boolean;
};

export type DayRange = { from: string; to: string };

export type CalendarEntry<T extends CalendarTaskInput> = {
  task: T;
  /** Marco: aparece como losango, só no dia do prazo. */
  milestone: boolean;
  startsHere: boolean;
  endsHere: boolean;
};

const MAX_WINDOW_DAYS = 62;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function toLocalDate(value: string | Date | null): Date | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "YYYY-MM-DD" do dia local de uma data. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Soma `n` dias a uma chave de dia. Aritmética em UTC: sem efeito de fuso ou horário de verão. */
export function addDaysToKey(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Índice da segunda-feira como 0 (segunda) a 6 (domingo). */
function mondayIndex(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function monthOf(key: string): { year: number; month: number } {
  const [y, m] = key.split("-").map(Number);
  return { year: y, month: m };
}

/** Primeiro dia do mês deslocado em `delta` meses a partir da chave dada. */
export function shiftMonthKey(key: string, delta: number): string {
  const { year, month } = monthOf(key);
  const index = year * 12 + (month - 1) + delta;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`;
}

/** Intervalo de dias ocupado pela tarefa, ou `null` se ela não tem nenhuma data. */
export function taskDayRange(task: CalendarTaskInput): DayRange | null {
  const start = toLocalDate(task.startDate);
  const due = toLocalDate(task.dueDate);
  if (!start && !due) return null;

  if (task.isMilestone) {
    const day = dayKey((due ?? start)!);
    return { from: day, to: day };
  }

  const a = dayKey((start ?? due)!);
  const b = dayKey((due ?? start)!);
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/**
 * Agrupa as tarefas por dia dentro da janela [windowFrom, windowTo].
 * Uma tarefa que cruza vários dias aparece em cada um deles. Tarefas sem
 * data não entram. Dentro do dia, marcos vêm primeiro e depois o título.
 */
export function buildDayIndex<T extends CalendarTaskInput>(
  tasks: T[],
  windowFrom: string,
  windowTo: string,
): Map<string, CalendarEntry<T>[]> {
  const index = new Map<string, CalendarEntry<T>[]>();
  if (windowFrom > windowTo) return index;

  for (const task of tasks) {
    const range = taskDayRange(task);
    if (!range) continue;
    const from = range.from > windowFrom ? range.from : windowFrom;
    const to = range.to < windowTo ? range.to : windowTo;
    if (from > to) continue;

    for (let key = from, i = 0; key <= to && i < MAX_WINDOW_DAYS; key = addDaysToKey(key, 1), i++) {
      const entries = index.get(key) ?? [];
      entries.push({
        task,
        milestone: task.isMilestone,
        startsHere: key === range.from,
        endsHere: key === range.to,
      });
      index.set(key, entries);
    }
  }

  for (const entries of index.values()) {
    entries.sort((a, b) => {
      if (a.milestone !== b.milestone) return a.milestone ? -1 : 1;
      return String((a.task as { title?: unknown }).title ?? "").localeCompare(
        String((b.task as { title?: unknown }).title ?? ""),
        "pt-BR",
      );
    });
  }
  return index;
}

/** Semanas (cada uma com 7 chaves, de segunda a domingo) que cobrem o mês inteiro. */
export function monthGrid(year: number, month: number): string[][] {
  const first = `${year}-${pad(month)}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${pad(month)}-${pad(lastDay)}`;

  const start = addDaysToKey(first, -mondayIndex(first));
  const end = addDaysToKey(last, 6 - mondayIndex(last));

  const weeks: string[][] = [];
  let week: string[] = [];
  for (let key = start; key <= end; key = addDaysToKey(key, 1)) {
    week.push(key);
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  return weeks;
}

/** Os 7 dias (segunda a domingo) da semana que contém a chave dada. */
export function weekKeys(anchor: string): string[] {
  const start = addDaysToKey(anchor, -mondayIndex(anchor));
  return Array.from({ length: 7 }, (_, i) => addDaysToKey(start, i));
}
