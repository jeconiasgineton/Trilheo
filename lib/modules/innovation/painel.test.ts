import { describe, expect, it } from "vitest";
import {
  daysParked,
  defaultMonthRange,
  monthKeyOfDate,
  monthRangeBounds,
  parseMonthParam,
  resolveMonthRange,
  summarizeBenefits,
  summarizeBusinessCases,
  summarizePipeline,
} from "./painel";

const NOW = new Date("2026-12-13T12:00:00Z");
const DAY = 86_400_000;

describe("parseMonthParam", () => {
  it("aceita YYYY-MM válido", () => {
    expect(parseMonthParam("2026-03")).toEqual({ year: 2026, month: 3 });
  });

  it("rejeita formato, mês fora de faixa e ano absurdo", () => {
    expect(parseMonthParam("2026-13")).toBeNull();
    expect(parseMonthParam("2026-00")).toBeNull();
    expect(parseMonthParam("26-03")).toBeNull();
    expect(parseMonthParam("2026-3")).toBeNull();
    expect(parseMonthParam("1999-01")).toBeNull();
    expect(parseMonthParam(null)).toBeNull();
  });
});

describe("resolveMonthRange", () => {
  it("sem parâmetros usa os últimos 12 meses terminando no mês atual", () => {
    const range = defaultMonthRange(NOW);
    expect(range.to).toBe("2026-12");
    expect(range.from).toBe("2026-01");
    expect(range.keys).toHaveLength(12);
    expect(range.keys[0]).toBe("2026-01");
    expect(range.keys[11]).toBe("2026-12");
  });

  it("atravessa a virada de ano ao montar o padrão", () => {
    const range = defaultMonthRange(new Date("2026-03-10T00:00:00Z"));
    expect(range.from).toBe("2025-04");
    expect(range.to).toBe("2026-03");
    expect(range.keys).toHaveLength(12);
  });

  it("aceita um intervalo válido entre anos", () => {
    const range = resolveMonthRange("2025-11", "2026-02", NOW);
    expect(range.keys).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("cai no padrão quando o intervalo está invertido", () => {
    const range = resolveMonthRange("2026-05", "2026-02", NOW);
    expect(range.to).toBe("2026-12");
  });

  it("cai no padrão quando passa de 36 meses", () => {
    const range = resolveMonthRange("2020-01", "2026-12", NOW);
    expect(range.to).toBe("2026-12");
    expect(range.keys).toHaveLength(12);
  });

  it("cai no padrão com entrada inválida", () => {
    expect(resolveMonthRange("lixo", "2026-02", NOW).to).toBe("2026-12");
  });

  it("monthRangeBounds dá início incluído e fim excluído em UTC", () => {
    const range = resolveMonthRange("2026-02", "2026-03", NOW);
    const bounds = monthRangeBounds(range);
    expect(bounds.fromInclusive.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(bounds.toExclusive.toISOString()).toBe("2026-04-01T00:00:00.000Z");
  });
});

describe("daysParked", () => {
  it("conta dias inteiros e nunca fica negativo", () => {
    expect(daysParked(new Date(NOW.getTime() - 3 * DAY - 1000), NOW)).toBe(3);
    expect(daysParked(new Date(NOW.getTime() + DAY), NOW)).toBe(0);
  });
});

describe("summarizePipeline", () => {
  it("conta por etapa na ordem do funil e ignora tipos desconhecidos", () => {
    const summary = summarizePipeline(
      [
        { stageType: "BACKLOG", updatedAt: new Date(NOW.getTime() - 2 * DAY) },
        { stageType: "BACKLOG", updatedAt: new Date(NOW.getTime() - 4 * DAY) },
        { stageType: "ANALYSIS", updatedAt: new Date(NOW.getTime() - 10 * DAY) },
        { stageType: "APPROVED", updatedAt: new Date(NOW.getTime() - 90 * DAY) },
        { stageType: "XPTO", updatedAt: NOW },
      ],
      NOW,
    );
    expect(summary.total).toBe(4);
    expect(summary.stages.map((s) => s.stageType)).toEqual([
      "BACKLOG",
      "TRIAGE",
      "ANALYSIS",
      "APPROVED",
      "REJECTED",
      "CONVERTED",
    ]);
    const backlog = summary.stages.find((s) => s.stageType === "BACKLOG")!;
    expect(backlog.count).toBe(2);
    expect(backlog.avgDaysParked).toBe(3);
  });

  it("média de dias parada considera só etapas abertas", () => {
    const summary = summarizePipeline(
      [
        { stageType: "BACKLOG", updatedAt: new Date(NOW.getTime() - 2 * DAY) },
        { stageType: "ANALYSIS", updatedAt: new Date(NOW.getTime() - 6 * DAY) },
        { stageType: "APPROVED", updatedAt: new Date(NOW.getTime() - 300 * DAY) },
      ],
      NOW,
    );
    expect(summary.open).toBe(2);
    expect(summary.avgDaysParkedOpen).toBe(4);
    const approved = summary.stages.find((s) => s.stageType === "APPROVED")!;
    expect(approved.isFinal).toBe(true);
    expect(approved.avgDaysParked).toBeNull();
  });

  it("sem ideias devolve zeros e médias nulas", () => {
    const summary = summarizePipeline([], NOW);
    expect(summary.total).toBe(0);
    expect(summary.avgDaysParkedOpen).toBeNull();
    expect(summary.stages.every((s) => s.count === 0 && s.avgDaysParked === null)).toBe(true);
  });
});

describe("summarizeBusinessCases", () => {
  const base = { capex: 10000, opexMonthly: 500, horizonMonths: 12 };

  it("conta por situação, agrupando as duas aprovações pendentes", () => {
    const summary = summarizeBusinessCases([
      { ...base, status: "DRAFT", benefitMonthly: 1000 },
      { ...base, status: "PENDING_GESTOR", benefitMonthly: 1000 },
      { ...base, status: "PENDING_ADMIN", benefitMonthly: 1000 },
      { ...base, status: "REJECTED", benefitMonthly: 1000 },
      { ...base, status: "APPROVED", benefitMonthly: 2000 },
    ]);
    expect(summary).toMatchObject({
      total: 5,
      draft: 1,
      inApproval: 2,
      rejected: 1,
      approved: 1,
    });
  });

  it("ROI médio usa só os aprovados com custo calculável", () => {
    // custo total = 10000 + 500*12 = 16000; benefício total = 2000*12 = 24000
    // lucro = 8000; ROI = 50%
    // segundo: capex 0, opex 0 => custo 0 => ROI null
    const summary = summarizeBusinessCases([
      { ...base, status: "APPROVED", benefitMonthly: 2000 },
      { capex: 0, opexMonthly: 0, horizonMonths: 12, benefitMonthly: 100, status: "APPROVED" },
      { ...base, status: "DRAFT", benefitMonthly: 9999 },
    ]);
    expect(summary.avgRoiApproved).toBe(50);
    expect(summary.approved).toBe(2);
    expect(summary.approvedWithoutRoi).toBe(1);
  });

  it("sem aprovados, ROI médio é nulo", () => {
    const summary = summarizeBusinessCases([{ ...base, status: "DRAFT", benefitMonthly: 1000 }]);
    expect(summary.avgRoiApproved).toBeNull();
  });

  it("ignora status desconhecido sem quebrar a contagem", () => {
    const summary = summarizeBusinessCases([{ ...base, status: "ESTRANHO", benefitMonthly: 1 }]);
    expect(summary.total).toBe(1);
    expect(summary.draft + summary.inApproval + summary.approved + summary.rejected).toBe(0);
  });
});

describe("summarizeBenefits", () => {
  const range = resolveMonthRange("2026-01", "2026-03", NOW);

  it("soma previsto por mês e realizado só onde foi lançado", () => {
    const summary = summarizeBenefits(
      [
        { period: new Date(Date.UTC(2026, 0, 1)), plannedAmount: 1000, actualAmount: 900 },
        { period: new Date(Date.UTC(2026, 0, 1)), plannedAmount: 500, actualAmount: null },
        { period: new Date(Date.UTC(2026, 1, 1)), plannedAmount: 1000, actualAmount: null },
      ],
      range,
    );
    expect(summary.months).toEqual([
      { month: "2026-01", planned: 1500, realized: 900 },
      { month: "2026-02", planned: 1000, realized: null },
      { month: "2026-03", planned: 0, realized: null },
    ]);
    expect(summary.planned).toBe(2500);
    expect(summary.realized).toBe(900);
    expect(summary.recordsTotal).toBe(3);
    expect(summary.recordsLaunched).toBe(1);
  });

  it("percentual de realização compara só com o previsto dos lançados", () => {
    const summary = summarizeBenefits(
      [
        { period: new Date(Date.UTC(2026, 0, 1)), plannedAmount: 1000, actualAmount: 800 },
        { period: new Date(Date.UTC(2026, 1, 1)), plannedAmount: 1000, actualAmount: 1200 },
        { period: new Date(Date.UTC(2026, 2, 1)), plannedAmount: 5000, actualAmount: null },
      ],
      range,
    );
    expect(summary.plannedWithActual).toBe(2000);
    expect(summary.realizationPercent).toBe(100);
  });

  it("sem lançamentos, percentual é nulo", () => {
    const summary = summarizeBenefits(
      [{ period: new Date(Date.UTC(2026, 0, 1)), plannedAmount: 1000, actualAmount: null }],
      range,
    );
    expect(summary.realizationPercent).toBeNull();
    expect(summary.realized).toBe(0);
  });

  it("registros fora do intervalo são ignorados", () => {
    const summary = summarizeBenefits(
      [
        { period: new Date(Date.UTC(2025, 11, 1)), plannedAmount: 999, actualAmount: 999 },
        { period: new Date(Date.UTC(2026, 3, 1)), plannedAmount: 999, actualAmount: 999 },
      ],
      range,
    );
    expect(summary.recordsTotal).toBe(0);
    expect(summary.planned).toBe(0);
  });

  it("usa a data em UTC, sem deslocar o mês", () => {
    // 1º de fevereiro às 00:00 UTC cai em fevereiro mesmo em fuso à frente de UTC
    expect(monthKeyOfDate(new Date("2026-02-01T00:00:00.000Z"))).toBe("2026-02");
    expect(monthKeyOfDate(new Date("2026-01-31T23:59:59.000Z"))).toBe("2026-01");
  });
});
