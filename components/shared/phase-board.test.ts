import { describe, expect, it } from "vitest";
import { dropTarget } from "./phase-board";

const items = [
  { id: "a", columnId: "fase-1" },
  { id: "b", columnId: "fase-2" },
];

describe("dropTarget (quadro de fases)", () => {
  it("soltar em outra coluna move o item para ela", () => {
    expect(dropTarget("item:a", "column:fase-2", items)).toEqual({ itemId: "a", columnId: "fase-2" });
  });

  it("soltar sobre outro cartão usa a coluna desse cartão", () => {
    expect(dropTarget("item:a", "item:b", items)).toEqual({ itemId: "a", columnId: "fase-2" });
  });

  it("soltar na mesma coluna não gera movimento", () => {
    expect(dropTarget("item:a", "column:fase-1", items)).toBeNull();
    expect(dropTarget("item:a", "item:a", items)).toBeNull();
  });

  it("soltar fora do quadro ou com item desconhecido não gera movimento", () => {
    expect(dropTarget("item:a", null, items)).toBeNull();
    expect(dropTarget("item:zzz", "column:fase-2", items)).toBeNull();
    expect(dropTarget("column:fase-1", "column:fase-2", items)).toBeNull();
  });
});
