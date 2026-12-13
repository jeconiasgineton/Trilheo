import { describe, expect, it } from "vitest";
import { criticalPath } from "./critical-path";

describe("criticalPath", () => {
  it("sem dependências não destaca nada", () => {
    const r = criticalPath(
      [{ id: "a", startDay: 0, endDay: 3 }, { id: "b", startDay: 5, endDay: 9 }],
      [],
    );
    expect(r.critical.size).toBe(0);
    expect(r.criticalEdges.size).toBe(0);
  });

  it("cadeia encadeada é toda crítica e as arestas também", () => {
    const r = criticalPath(
      [
        { id: "a", startDay: 0, endDay: 3 },
        { id: "b", startDay: 3, endDay: 6 },
        { id: "c", startDay: 6, endDay: 8 },
      ],
      [{ from: "a", to: "b" }, { from: "b", to: "c" }],
    );
    expect([...r.critical].sort()).toEqual(["a", "b", "c"]);
    expect(r.criticalEdges.has("a->b")).toBe(true);
    expect(r.criticalEdges.has("b->c")).toBe(true);
  });

  it("ramo mais curto com folga não é crítico", () => {
    // a -> c (longo, 10 dias) ; a -> d (curto, 2 dias) ; d sem sucessor, termina antes do fim do projeto
    const r = criticalPath(
      [
        { id: "a", startDay: 0, endDay: 2 },
        { id: "c", startDay: 2, endDay: 12 },
        { id: "d", startDay: 2, endDay: 4 },
      ],
      [{ from: "a", to: "c" }, { from: "a", to: "d" }],
    );
    expect(r.critical.has("a")).toBe(true);
    expect(r.critical.has("c")).toBe(true);
    expect(r.critical.has("d")).toBe(false);
    expect(r.criticalEdges.has("a->d")).toBe(false);
  });

  it("ciclo não gera destaque", () => {
    const r = criticalPath(
      [{ id: "a", startDay: 0, endDay: 2 }, { id: "b", startDay: 2, endDay: 4 }],
      [{ from: "a", to: "b" }, { from: "b", to: "a" }],
    );
    expect(r.critical.size).toBe(0);
  });

  it("ignora arestas que apontam para tarefas fora do gráfico", () => {
    const r = criticalPath(
      [{ id: "a", startDay: 0, endDay: 2 }],
      [{ from: "a", to: "fora" }],
    );
    expect(r.critical.size).toBe(0);
  });
});
