import { describe, expect, it } from "vitest";
import { isProjectConcluded } from "./concluded";

describe("isProjectConcluded", () => {
  it("lista sem tarefas não está concluída", () => {
    expect(isProjectConcluded([])).toBe(false);
  });

  it("todas em done está concluída", () => {
    expect(isProjectConcluded([{ status: "done" }, { status: "done" }])).toBe(true);
  });

  it("uma tarefa pendente impede a conclusão", () => {
    expect(isProjectConcluded([{ status: "done" }, { status: "review" }])).toBe(false);
  });
});
