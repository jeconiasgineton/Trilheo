import { describe, expect, it } from "vitest";
import { deltaDaysFromPixels, downstreamOf, resizeRange, shiftRange } from "./gantt-move";

describe("deltaDaysFromPixels", () => {
  it("converte pixels em dias pelo tamanho do dia da escala", () => {
    expect(deltaDaysFromPixels(84, 28)).toBe(3); // escala Dia: 3 dias
    expect(deltaDaysFromPixels(-40, 28)).toBe(-1);
    expect(deltaDaysFromPixels(13, 12)).toBe(1); // escala Semana
    expect(deltaDaysFromPixels(6, 28)).toBe(0); // pouco movimento não muda a data
  });

  it("protege contra largura inválida", () => {
    expect(deltaDaysFromPixels(50, 0)).toBe(0);
    expect(deltaDaysFromPixels(Number.NaN, 28)).toBe(0);
  });
});

describe("shiftRange (mover a barra)", () => {
  it("aceite: barra de 5 dias movida 3 dias para frente muda início e fim em 3 dias", () => {
    const bar = { startKey: "2026-03-02", endKey: "2026-03-06" };
    expect(shiftRange(bar, 3)).toEqual({ startKey: "2026-03-05", endKey: "2026-03-09" });
    expect(shiftRange(bar, 3).endKey.localeCompare(shiftRange(bar, 3).startKey)).toBeGreaterThan(0);
  });

  it("atravessa a virada do mês e do ano", () => {
    expect(shiftRange({ startKey: "2026-02-27", endKey: "2026-03-02" }, 2)).toEqual({
      startKey: "2026-03-01",
      endKey: "2026-03-04",
    });
    expect(shiftRange({ startKey: "2026-12-30", endKey: "2027-01-02" }, 3)).toEqual({
      startKey: "2027-01-02",
      endKey: "2027-01-05",
    });
  });

  it("move para trás também", () => {
    expect(shiftRange({ startKey: "2026-03-02", endKey: "2026-03-06" }, -3)).toEqual({
      startKey: "2026-02-27",
      endKey: "2026-03-03",
    });
  });
});

describe("resizeRange (alça de borda)", () => {
  const bar = { startKey: "2026-03-02", endKey: "2026-03-06" };

  it("altera só o início ou só o fim", () => {
    expect(resizeRange(bar, "start", -1)).toEqual({ startKey: "2026-03-01", endKey: "2026-03-06" });
    expect(resizeRange(bar, "end", 2)).toEqual({ startKey: "2026-03-02", endKey: "2026-03-08" });
  });

  it("início não passa do fim", () => {
    expect(resizeRange(bar, "start", 10)).toEqual({ startKey: "2026-03-06", endKey: "2026-03-06" });
  });

  it("fim não fica antes do início", () => {
    expect(resizeRange(bar, "end", -10)).toEqual({ startKey: "2026-03-02", endKey: "2026-03-02" });
  });
});

describe("downstreamOf (sucessoras)", () => {
  it("inclui sucessoras diretas e indiretas, sem a própria tarefa", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "x", to: "y" },
    ];
    expect(downstreamOf("a", edges).sort()).toEqual(["b", "c"]);
    expect(downstreamOf("c", edges)).toEqual([]);
  });

  it("não repete quando há caminhos em paralelo (losango)", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
      { from: "b", to: "d" },
      { from: "c", to: "d" },
    ];
    expect(downstreamOf("a", edges).sort()).toEqual(["b", "c", "d"]);
  });

  it("termina mesmo com ciclo no grafo", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "b", to: "a" },
    ];
    expect(downstreamOf("a", edges)).toEqual(["b"]);
  });
});
