/**
 * Painel de inovação (Fase 2 do plano de melhorias) — agregações puras.
 *
 * Nenhuma função aqui toca no banco: recebem linhas já filtradas pela
 * organização e devolvem os números exibidos no painel. Assim a regra de
 * negócio (contagem por etapa, média de ROI, previsto x realizado) fica
 * testável sem Postgres.
 *
 * Observação sobre "tempo parado" de ideias: o modelo não guarda histórico
 * de movimentação entre etapas. A métrica usa `updatedAt` da ideia como
 * aproximação. Qualquer edição da ideia reinicia a contagem.
 */

import {
  computeFinancials,
  type BusinessCaseStatus,
} from "../business-case/constants";
import {
  FINAL_STAGE_TYPES,
  STAGE_TYPE_COLORS,
  STAGE_TYPE_LABELS,
  STAGE_TYPES,
  type StageType,
} from "./constants";

const MS_PER_DAY = 86_400_000;
const MAX_RANGE_MONTHS = 36;
const DEFAULT_RANGE_MONTHS = 12;

// ── Período (meses no formato YYYY-MM, em UTC) ──────────────────────

export type MonthKey = string; // "YYYY-MM"

export type MonthRange = {
  from: MonthKey;
  to: MonthKey;
  /** Chaves de todos os meses do intervalo, em ordem crescente. */
  keys: MonthKey[];
};

const MONTH_RE = /^(\d{4})-(\d{2})$/;

/** Converte "YYYY-MM" em {year, month}; `null` se inválido. */
export function parseMonthParam(value: string | null | undefined): { year: number; month: number } | null {
  if (!value) return null;
  const match = MONTH_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month };
}

function formatMonthKey(year: number, month: number): MonthKey {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** Chave "YYYY-MM" de uma data, lida em UTC (benefícios são gravados no dia 1 em UTC). */
export function monthKeyOfDate(date: Date): MonthKey {
  return formatMonthKey(date.getUTCFullYear(), date.getUTCMonth() + 1);
}

/** Quantidade de meses entre dois pares (inclusive). */
function monthSpan(from: { year: number; month: number }, to: { year: number; month: number }): number {
  return (to.year - from.year) * 12 + (to.month - from.month) + 1;
}

/** Últimos `months` meses terminando no mês de `now` (UTC). */
export function defaultMonthRange(now: Date, months: number = DEFAULT_RANGE_MONTHS): MonthRange {
  const end = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  const startIndex = end.year * 12 + (end.month - 1) - (months - 1);
  const start = { year: Math.floor(startIndex / 12), month: (startIndex % 12) + 1 };
  return buildMonthRange(start, end);
}

function buildMonthRange(
  from: { year: number; month: number },
  to: { year: number; month: number },
): MonthRange {
  const keys: MonthKey[] = [];
  let year = from.year;
  let month = from.month;
  while (year * 12 + month <= to.year * 12 + to.month) {
    keys.push(formatMonthKey(year, month));
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return {
    from: formatMonthKey(from.year, from.month),
    to: formatMonthKey(to.year, to.month),
    keys,
  };
}

/**
 * Resolve o período pedido na URL. Entradas inválidas, intervalo invertido
 * ou com mais de 36 meses caem para os últimos 12 meses — o painel nunca
 * quebra por causa de um parâmetro ruim.
 */
export function resolveMonthRange(
  fromParam: string | null | undefined,
  toParam: string | null | undefined,
  now: Date,
): MonthRange {
  const from = parseMonthParam(fromParam);
  const to = parseMonthParam(toParam);
  if (!from || !to) return defaultMonthRange(now);
  const span = monthSpan(from, to);
  if (span < 1 || span > MAX_RANGE_MONTHS) return defaultMonthRange(now);
  return buildMonthRange(from, to);
}

/** Limites UTC para consulta: primeiro dia do mês inicial (incl.) e do mês seguinte ao final (excl.). */
export function monthRangeBounds(range: MonthRange): { fromInclusive: Date; toExclusive: Date } {
  const [fy, fm] = range.from.split("-").map(Number);
  const [ty, tm] = range.to.split("-").map(Number);
  return {
    fromInclusive: new Date(Date.UTC(fy, fm - 1, 1)),
    toExclusive: new Date(Date.UTC(ty, tm, 1)),
  };
}

// ── Funil de ideias ─────────────────────────────────────────────────

export type PipelineIdeaInput = {
  stageType: string;
  updatedAt: Date;
};

export type PipelineStageSummary = {
  stageType: StageType;
  label: string;
  color: string;
  isFinal: boolean;
  count: number;
  /** Média de dias desde a última atualização. Só para etapas abertas; `null` se não houver ideias. */
  avgDaysParked: number | null;
};

export type PipelineSummary = {
  stages: PipelineStageSummary[];
  total: number;
  open: number;
  avgDaysParkedOpen: number | null;
};

/** Dias inteiros entre `since` e `now`, nunca negativo. */
export function daysParked(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / MS_PER_DAY));
}

/**
 * Conta ideias por tipo de etapa (na ordem do funil) e calcula a média de
 * dias parada nas etapas abertas. Etapas finais (aprovada, reprovada,
 * convertida) não entram na média: a ideia já saiu do funil.
 */
export function summarizePipeline(ideas: PipelineIdeaInput[], now: Date): PipelineSummary {
  const counts = new Map<StageType, number>();
  const daysSum = new Map<StageType, number>();
  let openDaysSum = 0;
  let open = 0;

  for (const idea of ideas) {
    if (!(STAGE_TYPES as readonly string[]).includes(idea.stageType)) continue;
    const stageType = idea.stageType as StageType;
    counts.set(stageType, (counts.get(stageType) ?? 0) + 1);
    if (!FINAL_STAGE_TYPES.has(stageType)) {
      const days = daysParked(idea.updatedAt, now);
      daysSum.set(stageType, (daysSum.get(stageType) ?? 0) + days);
      openDaysSum += days;
      open += 1;
    }
  }

  const stages: PipelineStageSummary[] = STAGE_TYPES.map((stageType) => {
    const count = counts.get(stageType) ?? 0;
    const isFinal = FINAL_STAGE_TYPES.has(stageType);
    return {
      stageType,
      label: STAGE_TYPE_LABELS[stageType],
      color: STAGE_TYPE_COLORS[stageType],
      isFinal,
      count,
      avgDaysParked: !isFinal && count > 0 ? round1((daysSum.get(stageType) ?? 0) / count) : null,
    };
  });

  return {
    stages,
    total: stages.reduce((sum, s) => sum + s.count, 0),
    open,
    avgDaysParkedOpen: open > 0 ? round1(openDaysSum / open) : null,
  };
}

// ── Business cases ──────────────────────────────────────────────────

export type PainelBusinessCaseInput = {
  status: string;
  capex: number;
  opexMonthly: number;
  benefitMonthly: number;
  horizonMonths: number;
};

export type BusinessCaseSummary = {
  total: number;
  draft: number;
  /** Aguardando gestor ou admin. */
  inApproval: number;
  approved: number;
  rejected: number;
  /** ROI médio (%) dos aprovados que têm ROI calculável. `null` se nenhum. */
  avgRoiApproved: number | null;
  /** Aprovados cujo ROI não pode ser calculado (custo total zero). */
  approvedWithoutRoi: number;
};

export function summarizeBusinessCases(cases: PainelBusinessCaseInput[]): BusinessCaseSummary {
  const summary: BusinessCaseSummary = {
    total: cases.length,
    draft: 0,
    inApproval: 0,
    approved: 0,
    rejected: 0,
    avgRoiApproved: null,
    approvedWithoutRoi: 0,
  };
  const roiValues: number[] = [];

  for (const bc of cases) {
    switch (bc.status as BusinessCaseStatus) {
      case "DRAFT":
        summary.draft += 1;
        break;
      case "PENDING_GESTOR":
      case "PENDING_ADMIN":
        summary.inApproval += 1;
        break;
      case "REJECTED":
        summary.rejected += 1;
        break;
      case "APPROVED": {
        summary.approved += 1;
        const { roiPercent } = computeFinancials(
          bc.capex,
          bc.opexMonthly,
          bc.benefitMonthly,
          bc.horizonMonths,
        );
        if (roiPercent === null) summary.approvedWithoutRoi += 1;
        else roiValues.push(roiPercent);
        break;
      }
      default:
        break;
    }
  }

  if (roiValues.length > 0) {
    summary.avgRoiApproved = round1(roiValues.reduce((a, b) => a + b, 0) / roiValues.length);
  }
  return summary;
}

// ── Benefícios (previsto x realizado) ───────────────────────────────

export type BenefitRecordInput = {
  period: Date;
  plannedAmount: number;
  actualAmount: number | null;
};

export type BenefitMonthRow = {
  month: MonthKey;
  planned: number;
  /** `null` quando nenhum registro do mês tem realizado lançado. */
  realized: number | null;
};

export type BenefitSummary = {
  months: BenefitMonthRow[];
  planned: number;
  realized: number;
  /** Previsto somente dos registros que têm realizado lançado. */
  plannedWithActual: number;
  /** Realizado / previsto dos lançados, em %. `null` se nada foi lançado. */
  realizationPercent: number | null;
  recordsTotal: number;
  recordsLaunched: number;
};

/** Soma previsto e realizado por mês, dentro do intervalo. Registros fora do intervalo são ignorados. */
export function summarizeBenefits(records: BenefitRecordInput[], range: MonthRange): BenefitSummary {
  const byMonth = new Map<MonthKey, { planned: number; realized: number; launched: number }>();
  for (const key of range.keys) byMonth.set(key, { planned: 0, realized: 0, launched: 0 });

  let planned = 0;
  let realized = 0;
  let plannedWithActual = 0;
  let recordsTotal = 0;
  let recordsLaunched = 0;

  for (const record of records) {
    const key = monthKeyOfDate(record.period);
    const bucket = byMonth.get(key);
    if (!bucket) continue;
    recordsTotal += 1;
    bucket.planned += record.plannedAmount;
    planned += record.plannedAmount;
    if (record.actualAmount !== null) {
      bucket.realized += record.actualAmount;
      bucket.launched += 1;
      realized += record.actualAmount;
      plannedWithActual += record.plannedAmount;
      recordsLaunched += 1;
    }
  }

  const months: BenefitMonthRow[] = range.keys.map((key) => {
    const bucket = byMonth.get(key)!;
    return {
      month: key,
      planned: bucket.planned,
      realized: bucket.launched > 0 ? bucket.realized : null,
    };
  });

  return {
    months,
    planned,
    realized,
    plannedWithActual,
    realizationPercent: plannedWithActual > 0 ? round1((realized / plannedWithActual) * 100) : null,
    recordsTotal,
    recordsLaunched,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
