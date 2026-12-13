import { describe, expect, it } from "vitest";
import { buildCaseKey, missingRequiredTemplates, planMove } from "./rules";

const STAGES = ["portaria", "doca", "saida"];
const OFF = { allowBackward: false, allowSkipStages: false, allowReopen: false };
const ALL = { allowBackward: true, allowSkipStages: true, allowReopen: true };

describe("planMove", () => {
  it("avança uma etapa por padrão, cobrando a etapa que está sendo deixada", () => {
    expect(planMove({ stageIds: STAGES, currentStageId: "portaria", targetStageId: "doca", completed: false, rules: OFF }))
      .toEqual({ ok: true, kind: "forward", skipped: false, reopened: false, gateStageId: "portaria" });
  });

  it("recusa pular etapa sem a flag e aceita com ela, marcando como pulada", () => {
    const off = planMove({ stageIds: STAGES, currentStageId: "portaria", targetStageId: "saida", completed: false, rules: OFF });
    expect(off).toEqual({ ok: false, code: "SKIP_NOT_ALLOWED" });
    const on = planMove({ stageIds: STAGES, currentStageId: "portaria", targetStageId: "saida", completed: false, rules: ALL });
    expect(on).toEqual({ ok: true, kind: "skip", skipped: true, reopened: false, gateStageId: "portaria" });
  });

  it("recusa voltar sem a flag; com ela, cobra a etapa de destino", () => {
    expect(planMove({ stageIds: STAGES, currentStageId: "doca", targetStageId: "portaria", completed: false, rules: OFF }))
      .toEqual({ ok: false, code: "BACKWARD_NOT_ALLOWED" });
    expect(planMove({ stageIds: STAGES, currentStageId: "doca", targetStageId: "portaria", completed: false, rules: ALL }))
      .toEqual({ ok: true, kind: "backward", skipped: false, reopened: false, gateStageId: "portaria" });
  });

  it("recusa reabrir caso concluído sem a flag; com ela, cobra a etapa de destino", () => {
    expect(planMove({ stageIds: STAGES, currentStageId: "saida", targetStageId: "doca", completed: true, rules: OFF }))
      .toEqual({ ok: false, code: "REOPEN_NOT_ALLOWED" });
    expect(planMove({ stageIds: STAGES, currentStageId: "saida", targetStageId: "doca", completed: true, rules: ALL }))
      .toEqual({ ok: true, kind: "reopen", skipped: false, reopened: true, gateStageId: "doca" });
  });

  it("rejeita mesma etapa e etapa desconhecida", () => {
    expect(planMove({ stageIds: STAGES, currentStageId: "doca", targetStageId: "doca", completed: false, rules: ALL }))
      .toEqual({ ok: false, code: "SAME_STAGE" });
    expect(planMove({ stageIds: STAGES, currentStageId: "doca", targetStageId: "x", completed: false, rules: ALL }))
      .toEqual({ ok: false, code: "UNKNOWN_STAGE" });
  });
});

describe("missingRequiredTemplates", () => {
  it("lista só os obrigatórios sem envio desde a entrada", () => {
    expect(missingRequiredTemplates(["a", "b", "c"], [{ templateId: "a" }, { templateId: "x" }])).toEqual(["b", "c"]);
  });
  it("retorna vazio quando todos estão atendidos", () => {
    expect(missingRequiredTemplates(["a"], [{ templateId: "a" }, { templateId: "a" }])).toEqual([]);
  });
});

describe("buildCaseKey", () => {
  it("normaliza espaços e maiúsculas e junta com |", () => {
    expect(buildCaseKey(["  abc  1d23 ", "2026-12-13"])).toBe("ABC 1D23|2026-12-13");
  });
  it("aceita listas como texto", () => {
    expect(buildCaseKey([["a", "b"]])).toBe("A,B");
  });
  it("retorna null se algum valor estiver vazio", () => {
    expect(buildCaseKey(["ABC", "   "])).toBeNull();
    expect(buildCaseKey([undefined])).toBeNull();
  });
  it("placa+data diferentes geram chaves diferentes", () => {
    expect(buildCaseKey(["ABC1D23", "2026-12-13"])).not.toBe(buildCaseKey(["ABC1D23", "2026-12-14"]));
  });
});
