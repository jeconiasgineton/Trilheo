import { describe, expect, it } from "vitest";
import { actorDisplayName, describeActivity, formatPeriod } from "./describe";

describe("describeActivity", () => {
  it("aprovação de business case como admin mostra o nome de quem aprovou", () => {
    const text = describeActivity({
      entityType: "BUSINESS_CASE",
      action: "APPROVED_ADMIN",
      actorName: "Ana Souza",
      actorId: "u1",
      payload: { workflowId: "l1" },
    });
    expect(text).toBe("Ana Souza aprovou como admin e gerou o projeto");
  });

  it("mudança de etapa para etapa de aprovação usa o verbo aprovar", () => {
    const text = describeActivity({
      entityType: "IDEA",
      action: "STAGE_CHANGED",
      actorName: "Bruno",
      actorId: "u2",
      payload: { from: "Análise", to: "Aprovada", stageType: "APPROVED" },
    });
    expect(text).toBe("Bruno aprovou a ideia (Aprovada)");
  });

  it("mudança de etapa comum mostra origem e destino", () => {
    const text = describeActivity({
      entityType: "IDEA",
      action: "STAGE_CHANGED",
      actorName: "Carla",
      actorId: "u3",
      payload: { from: "Backlog", to: "Triagem", stageType: "TRIAGE" },
    });
    expect(text).toBe("Carla moveu a ideia de Backlog para Triagem");
  });

  it("registro de benefício mostra o período no formato brasileiro", () => {
    const text = describeActivity({
      entityType: "BUSINESS_CASE",
      action: "BENEFIT_RECORDED",
      actorName: "Dani",
      actorId: "u4",
      payload: { period: "2026-03", planned: 1000, actual: 900 },
    });
    expect(text).toBe("Dani registrou o benefício de 03/2026");
  });

  it("criação de ideia por envio público não tem ator de usuário", () => {
    const text = describeActivity({
      entityType: "IDEA",
      action: "CREATED",
      actorName: null,
      actorId: null,
      payload: { title: "X", public: true },
    });
    expect(text).toBe("Envio público criou a ideia");
  });

  it("ação sem usuário e sem envio público vira ação do sistema", () => {
    expect(
      describeActivity({ entityType: "BUSINESS_CASE", action: "UPDATED", actorName: null, actorId: null, payload: null }),
    ).toBe("Sistema editou o business case");
  });

  it("usuário removido não aparece como sistema", () => {
    expect(actorDisplayName({ actorName: null, actorId: "x", payload: null, action: "CREATED", entityType: "IDEA" })).toBe(
      "Usuário removido",
    );
  });
});

describe("formatPeriod", () => {
  it("converte AAAA-MM em MM/AAAA e devolve entradas inválidas como vieram", () => {
    expect(formatPeriod("2026-03")).toBe("03/2026");
    expect(formatPeriod("março")).toBe("março");
  });
});
