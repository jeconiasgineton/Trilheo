import { describe, expect, it } from "vitest";
import { fieldMatches, idleTriggerKey, isIdleFor } from "./automations";

describe("fieldMatches", () => {
  it("compara booleanos e textos por igualdade", () => {
    expect(fieldMatches("eq", true, true)).toBe(true);
    expect(fieldMatches("eq", false, true)).toBe(false);
    expect(fieldMatches("neq", false, true)).toBe(true);
    expect(fieldMatches("eq", "Sim", "Sim")).toBe(true);
    expect(fieldMatches("neq", "Não", "Sim")).toBe(true);
  });

  it("compara números com gt/lt e não confunde booleano com número", () => {
    expect(fieldMatches("gt", 12, 10)).toBe(true);
    expect(fieldMatches("lt", 12, 10)).toBe(false);
    expect(fieldMatches("eq", 10, 10)).toBe(true);
    expect(fieldMatches("eq", true, 1)).toBe(false);
    expect(fieldMatches("gt", "12", 10)).toBe(false);
  });

  it("campo sem resposta nunca casa, nem com neq", () => {
    expect(fieldMatches("neq", undefined, "Sim")).toBe(false);
    expect(fieldMatches("neq", null, "Sim")).toBe(false);
    expect(fieldMatches("neq", "", "Sim")).toBe(false);
    expect(fieldMatches("eq", undefined, false)).toBe(false);
  });
});

describe("caso parado", () => {
  const entered = new Date("2026-12-10T09:00:00.000Z");

  it("dispara só depois de N dias completos na etapa", () => {
    expect(isIdleFor(entered, new Date("2026-12-11T08:59:59.000Z"), 1)).toBe(false);
    expect(isIdleFor(entered, new Date("2026-12-11T09:00:00.000Z"), 1)).toBe(true);
    expect(isIdleFor(entered, new Date("2026-12-12T09:00:00.000Z"), 3)).toBe(false);
  });

  it("a chave de execução muda a cada entrada na etapa", () => {
    expect(idleTriggerKey(entered)).toBe("tempo:2026-12-10T09:00:00.000Z");
    expect(idleTriggerKey(new Date("2026-12-11T00:00:00.000Z"))).not.toBe(idleTriggerKey(entered));
  });
});
