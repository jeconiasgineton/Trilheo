import { describe, expect, it } from "vitest";
import { canConfirmPhaseDelete, type PhaseDeleteSummary } from "./delete-confirmation";

const base: PhaseDeleteSummary = {
  phaseName: "Em análise",
  blockedReason: null,
  itemCount: 0,
  itemLabel: "ideias",
  consequences: [],
};

describe("canConfirmPhaseDelete", () => {
  it("libera só com o nome exato da fase", () => {
    expect(canConfirmPhaseDelete(base, "Em análise")).toBe(true);
    expect(canConfirmPhaseDelete(base, "  Em análise  ")).toBe(true);
    expect(canConfirmPhaseDelete(base, "")).toBe(false);
    expect(canConfirmPhaseDelete(base, "Em analise")).toBe(false);
    expect(canConfirmPhaseDelete(base, "Em")).toBe(false);
  });

  it("nunca libera quando a exclusão está bloqueada", () => {
    const blocked = { ...base, blockedReason: "Esta fase tem 2 ideias." };
    expect(canConfirmPhaseDelete(blocked, "Em análise")).toBe(false);
  });

  it("não libera nome vazio, mesmo que a fase também seja vazia", () => {
    expect(canConfirmPhaseDelete({ ...base, phaseName: "   " }, "   ")).toBe(false);
  });
});
