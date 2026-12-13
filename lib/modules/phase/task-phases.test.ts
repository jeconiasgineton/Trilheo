import { describe, expect, it } from "vitest";
import { DEFAULT_TASK_PHASES, normalizePhaseName, statusForPhase } from "./task-phases";

describe("fases de tarefas", () => {
  it("as cinco fases padrão têm os mesmos status de hoje e uma só conclusão", () => {
    expect(DEFAULT_TASK_PHASES.map((p) => p.semantic)).toEqual(["backlog", "todo", "in_progress", "review", "done"]);
    expect(DEFAULT_TASK_PHASES.filter((p) => p.isFinal).map((p) => p.semantic)).toEqual(["done"]);
  });

  it("fase padrão grava o próprio status; fase personalizada vira 'em andamento'", () => {
    expect(statusForPhase("review")).toBe("review");
    expect(statusForPhase("done")).toBe("done");
    expect(statusForPhase("custom")).toBe("in_progress");
  });

  it("nomes duplicados são detectados ignorando caixa e espaços extras", () => {
    expect(normalizePhaseName("  Em   Revisão ")).toBe(normalizePhaseName("em revisão"));
    expect(normalizePhaseName("Bloqueado")).not.toBe(normalizePhaseName("Bloqueio"));
  });
});
