import { describe, expect, it } from "vitest";
import { phaseDeleteSummary, swapOrder } from "./phase-editor";

describe("swapOrder (reordenar fases)", () => {
  it("troca com a vizinha de cima e de baixo", () => {
    expect(swapOrder(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(swapOrder(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
  });

  it("não sai dos limites da lista", () => {
    expect(swapOrder(["a", "b"], 0, -1)).toBeNull();
    expect(swapOrder(["a", "b"], 1, 1)).toBeNull();
  });

  it("não altera a lista original", () => {
    const ids = ["a", "b", "c"];
    swapOrder(ids, 0, 1);
    expect(ids).toEqual(["a", "b", "c"]);
  });
});

describe("phaseDeleteSummary (confirmação de exclusão)", () => {
  it("fase vazia não tem consequências nem bloqueio", () => {
    const s = phaseDeleteSummary({ id: "f1", name: "Testes", itemCount: 0 }, 3, "tarefas");
    expect(s.blockedReason).toBeNull();
    expect(s.consequences).toEqual([]);
  });

  it("fase com itens avisa que serão movidos", () => {
    const s = phaseDeleteSummary({ id: "f1", name: "Testes", itemCount: 2 }, 3, "tarefas");
    expect(s.blockedReason).toBeNull();
    expect(s.itemCount).toBe(2);
    expect(s.consequences[0]).toContain("movidos");
  });

  it("não permite excluir a última fase", () => {
    const s = phaseDeleteSummary({ id: "f1", name: "Única", itemCount: 0 }, 1, "tarefas");
    expect(s.blockedReason).toContain("última fase");
  });

  it("fase de conclusão só é protegida quando a regra vale (tarefas)", () => {
    const fase = { id: "f1", name: "Final", itemCount: 0, isFinal: true };
    expect(phaseDeleteSummary(fase, 4, "ideias").blockedReason).toBeNull();
    expect(phaseDeleteSummary(fase, 4, "ideias", true).blockedReason).toContain("conclusão");
  });

  it("não permite excluir a fase de conclusão", () => {
    const s = phaseDeleteSummary({ id: "f1", name: "Concluído", itemCount: 0, isFinal: true }, 4, "tarefas", true);
    expect(s.blockedReason).toContain("conclusão");
  });
});
