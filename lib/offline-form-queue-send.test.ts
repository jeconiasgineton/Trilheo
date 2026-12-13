import { describe, expect, it, vi } from "vitest";
import type { QueuedSubmission } from "./offline-form-queue";
import { sendQueuedItem, type QueueActions } from "./offline-form-queue-send";

function item(extra: Partial<QueuedSubmission> = {}): QueuedSubmission {
  return {
    queueId: "q1",
    ownerKey: "org:user",
    templateId: "t1",
    templateTitle: "Inspeção",
    answers: { a: 1 },
    clientSubmittedAt: "2026-12-13T10:00:00.000Z",
    createdAt: "2026-12-13T10:00:00.000Z",
    status: "pending",
    attempts: 0,
    ...extra,
  };
}

function actions(overrides: Partial<QueueActions> = {}): QueueActions {
  return {
    submitForm: vi.fn(async () => ({ ok: true as const })),
    submitCaseForm: vi.fn(async () => ({ ok: true as const })),
    startCase: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  };
}

describe("sendQueuedItem", () => {
  it("item sem tipo (antigo) é formulário avulso", async () => {
    const a = actions();
    expect(await sendQueuedItem(item(), a, true)).toEqual({ kind: "sent" });
    expect(a.submitForm).toHaveBeenCalledWith({ templateId: "t1", answers: { a: 1 }, clientSubmittedAt: "2026-12-13T10:00:00.000Z" });
    expect(a.submitCaseForm).not.toHaveBeenCalled();
  });

  it("envio para caso existente usa o caseId", async () => {
    const a = actions();
    expect(await sendQueuedItem(item({ kind: "caseStage", caseId: "c1" }), a, true)).toEqual({ kind: "sent" });
    expect(a.submitCaseForm).toHaveBeenCalledWith(expect.objectContaining({ caseId: "c1", templateId: "t1" }));
    expect(a.submitForm).not.toHaveBeenCalled();
  });

  it("abertura de caso novo usa o workflowId", async () => {
    const a = actions();
    expect(await sendQueuedItem(item({ kind: "caseStart", workflowId: "w1" }), a, true)).toEqual({ kind: "sent" });
    expect(a.startCase).toHaveBeenCalledWith(expect.objectContaining({ workflowId: "w1" }));
  });

  it("recusa do servidor é definitiva e leva o motivo", async () => {
    const a = actions({ submitCaseForm: vi.fn(async () => ({ ok: false as const, error: "O caso já está concluído." })) });
    expect(await sendQueuedItem(item({ kind: "caseStage", caseId: "c1" }), a, true)).toEqual({
      kind: "rejected",
      reason: "O caso já está concluído.",
    });
  });

  it("sessão expirada é transitória e não conta como falha", async () => {
    const a = actions({
      submitCaseForm: vi.fn(async () => ({ ok: false as const, error: "Sessão expirada.", retryable: true })),
    });
    expect(await sendQueuedItem(item({ kind: "caseStage", caseId: "c1" }), a, true)).toEqual({
      kind: "retry",
      countsAsFailure: false,
    });
  });

  it("exceção conta como falha só quando há rede", async () => {
    const boom = actions({ submitForm: vi.fn(async () => { throw new Error("rede"); }) });
    expect(await sendQueuedItem(item(), boom, true)).toEqual({ kind: "retry", countsAsFailure: true });
    expect(await sendQueuedItem(item(), boom, false)).toEqual({ kind: "retry", countsAsFailure: false });
  });

  it("item de caso sem o id do caso é recusado sem chamar o servidor", async () => {
    const a = actions();
    const outcome = await sendQueuedItem(item({ kind: "caseStage" }), a, true);
    expect(outcome.kind).toBe("rejected");
    expect(a.submitCaseForm).not.toHaveBeenCalled();
  });
});
