import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  describeRecurrence,
  nextOccurrenceKey,
  parseRecurrenceRule,
} from "./recurrence";

describe("nextOccurrenceKey — mensal", () => {
  it("dia 31 em janeiro vai para 28/02 em ano não bissexto (aceite da fase 7)", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY", monthDay: 31 }, "2026-01-31")).toBe("2026-02-28");
  });

  it("ancora no dia escolhido: 28/02 com dia 31 volta para 31/03", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY", monthDay: 31 }, "2026-02-28")).toBe("2026-03-31");
  });

  it("ano bissexto: 31/01/2028 vai para 29/02/2028", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY", monthDay: 31 }, "2028-01-31")).toBe("2028-02-29");
  });

  it("virada de ano: dezembro vai para janeiro do ano seguinte", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY", monthDay: 15 }, "2026-12-15")).toBe("2027-01-15");
  });

  it("sem dia escolhido usa o dia da ocorrência concluída", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY" }, "2026-04-30")).toBe("2026-05-30");
  });

  it("dia 30 em fevereiro de ano comum cai em 28", () => {
    expect(nextOccurrenceKey({ freq: "MONTHLY", monthDay: 30 }, "2027-01-30")).toBe("2027-02-28");
  });
});

describe("nextOccurrenceKey — diária e semanal", () => {
  it("diária: dia seguinte, inclusive na virada do mês e do ano", () => {
    expect(nextOccurrenceKey({ freq: "DAILY" }, "2026-02-28")).toBe("2026-03-01");
    expect(nextOccurrenceKey({ freq: "DAILY" }, "2026-12-31")).toBe("2027-01-01");
  });

  it("semanal no dia escolhido: próxima segunda-feira depois de uma quarta", () => {
    // 2026-12-16 é quarta-feira; weekday 1 = segunda
    expect(nextOccurrenceKey({ freq: "WEEKLY", weekday: 1 }, "2026-12-16")).toBe("2026-12-21");
  });

  it("semanal no mesmo dia da semana: avança uma semana, nunca repete o dia", () => {
    expect(nextOccurrenceKey({ freq: "WEEKLY", weekday: 3 }, "2026-12-16")).toBe("2026-12-23");
  });

  it("semanal sem dia escolhido mantém o dia da semana concluído", () => {
    expect(nextOccurrenceKey({ freq: "WEEKLY" }, "2026-12-16")).toBe("2026-12-23");
  });
});

describe("parseRecurrenceRule", () => {
  it("aceita regras válidas e descarta lixo do JSON", () => {
    expect(parseRecurrenceRule({ freq: "MONTHLY", monthDay: 31 })).toEqual({ freq: "MONTHLY", monthDay: 31 });
    expect(parseRecurrenceRule({ freq: "DAILY", paused: true })).toEqual({ freq: "DAILY", paused: true });
    expect(parseRecurrenceRule(null)).toBeNull();
    expect(parseRecurrenceRule("DAILY")).toBeNull();
    expect(parseRecurrenceRule({ freq: "YEARLY" })).toBeNull();
    expect(parseRecurrenceRule({ freq: "MONTHLY", monthDay: 32 })).toBeNull();
    expect(parseRecurrenceRule({ freq: "WEEKLY", weekday: 7 })).toBeNull();
  });

  it("ignora campos que não se aplicam à frequência", () => {
    expect(parseRecurrenceRule({ freq: "DAILY", monthDay: 5 })).toEqual({ freq: "DAILY" });
  });
});

describe("datas de calendário sem efeito de fuso/horário de verão", () => {
  it("atravessar a semana da mudança de horário (out/2026) não altera a chave", () => {
    // Chaves são dias de calendário: somar dias não depende de hora local.
    expect(addDays("2026-10-17", 1)).toBe("2026-10-18");
    expect(addDays("2026-10-18", 7)).toBe("2026-10-25");
    expect(daysBetween("2026-10-10", "2026-11-01")).toBe(22);
  });

  it("semana de fevereiro com dia 29 em ano bissexto", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
  });
});

describe("describeRecurrence", () => {
  it("descreve a regra para a interface", () => {
    expect(describeRecurrence({ freq: "MONTHLY", monthDay: 31 })).toBe("Mensalmente, dia 31");
    expect(describeRecurrence({ freq: "WEEKLY", weekday: 1 })).toBe("Semanalmente, segunda");
    expect(describeRecurrence({ freq: "DAILY", paused: true })).toBe("Diariamente (pausada)");
  });
});
