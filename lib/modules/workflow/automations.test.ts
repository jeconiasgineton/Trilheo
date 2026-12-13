import { describe, expect, it } from "vitest";
import { fieldMatches, idleTriggerKey, isIdleFor, isPermutationOf, originStageIdOf } from "./automations";

describe("fieldMatches: comparação com valor", () => {
  it("igual, diferente, maior e menor com números", () => {
    expect(fieldMatches("eq", 10, 10)).toBe(true);
    expect(fieldMatches("neq", 10, 10)).toBe(false);
    expect(fieldMatches("gt", 12, 10)).toBe(true);
    expect(fieldMatches("lt", 12, 10)).toBe(false);
    expect(fieldMatches("gt", "12", 10)).toBe(false);
  });

  it("booleanos não se confundem com números", () => {
    expect(fieldMatches("eq", true, true)).toBe(true);
    expect(fieldMatches("eq", false, true)).toBe(false);
    expect(fieldMatches("eq", true, 1)).toBe(false);
    expect(fieldMatches("neq", false, true)).toBe(true);
  });

  it("datas em AAAA-MM-DD comparam por ordem", () => {
    expect(fieldMatches("gt", "2026-12-14", "2026-12-13")).toBe(true);
    expect(fieldMatches("lt", "2026-12-14", "2026-12-13")).toBe(false);
  });

  it("contém e não contém: texto sem diferenciar maiúsculas, e lista de múltipla escolha", () => {
    expect(fieldMatches("contains", "ABC1D23", "d23")).toBe(true);
    expect(fieldMatches("notContains", "ABC1D23", "xyz")).toBe(true);
    expect(fieldMatches("contains", "ABC1D23", "xyz")).toBe(false);
    expect(fieldMatches("contains", ["Frio", "Seco"], "Seco")).toBe(true);
    expect(fieldMatches("notContains", ["Frio"], "Seco")).toBe(true);
  });
});

describe("fieldMatches: comparação com outro campo", () => {
  it("compara as respostas dos dois campos", () => {
    expect(fieldMatches("eq", "ABC1D23", "ABC1D23")).toBe(true);
    expect(fieldMatches("neq", "ABC1D23", "XYZ9999")).toBe(true);
    expect(fieldMatches("gt", 9, 4)).toBe(true);
  });

  it("se o outro campo não estiver preenchido, nada casa", () => {
    expect(fieldMatches("eq", "ABC", undefined)).toBe(false);
    expect(fieldMatches("neq", "ABC", "")).toBe(false);
    expect(fieldMatches("notContains", "ABC", null)).toBe(false);
  });
});

describe("fieldMatches: presença (sem valor de comparação)", () => {
  it("com valor e sem valor", () => {
    expect(fieldMatches("filled", "ABC", undefined)).toBe(true);
    expect(fieldMatches("filled", 0, undefined)).toBe(true);
    expect(fieldMatches("filled", false, undefined)).toBe(true);
    expect(fieldMatches("filled", undefined, undefined)).toBe(false);
    expect(fieldMatches("filled", "", undefined)).toBe(false);
    expect(fieldMatches("filled", [], undefined)).toBe(false);
    expect(fieldMatches("empty", undefined, undefined)).toBe(true);
    expect(fieldMatches("empty", "ABC", undefined)).toBe(false);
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

describe("ordem das regras de uma etapa", () => {
  it("aceita só a mesma lista de ids, em qualquer ordem", () => {
    expect(isPermutationOf(["a", "b", "c"], ["c", "a", "b"])).toBe(true);
    expect(isPermutationOf([], [])).toBe(true);
  });

  it("recusa id faltando, sobrando, repetido ou de outra etapa", () => {
    expect(isPermutationOf(["a", "b"], ["a"])).toBe(false);
    expect(isPermutationOf(["a", "b"], ["a", "b", "c"])).toBe(false);
    expect(isPermutationOf(["a", "b"], ["a", "a"])).toBe(false);
    expect(isPermutationOf(["a", "b"], ["a", "x"])).toBe(false);
  });

  it("lê a etapa de origem do gatilho", () => {
    expect(originStageIdOf({ stageId: "s1", days: 3 })).toBe("s1");
    expect(originStageIdOf({})).toBeUndefined();
    expect(originStageIdOf(null)).toBeUndefined();
  });
});
