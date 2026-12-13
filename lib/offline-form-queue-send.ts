import type { QueuedSubmission } from "./offline-form-queue";
import type { SendOutcome } from "./offline-form-queue-flush";

/** Resultado de uma ação de envio, do jeito que o servidor devolve. */
export type SendActionResult = { ok: true } | { ok: false; error: string; retryable?: boolean };

export type SendActionInput = { templateId: string; answers: Record<string, unknown>; clientSubmittedAt: string };

export type QueueActions = {
  submitForm: (input: SendActionInput) => Promise<SendActionResult>;
  submitCaseForm: (input: SendActionInput & { caseId: string }) => Promise<SendActionResult>;
  startCase: (input: SendActionInput & { workflowId: string }) => Promise<SendActionResult>;
};

/**
 * Envia um item da fila conforme o tipo. Só "recusado" é definitivo. Sessão expirada
 * e falta de rede são transitórios: o item fica na fila e tenta de novo.
 */
export async function sendQueuedItem(
  item: QueuedSubmission,
  actions: QueueActions,
  onLine: boolean,
): Promise<SendOutcome> {
  const base: SendActionInput = {
    templateId: item.templateId,
    answers: item.answers,
    clientSubmittedAt: item.clientSubmittedAt,
  };
  try {
    let result: SendActionResult;
    if (item.kind === "caseStage") {
      if (!item.caseId) return { kind: "rejected", reason: "Coleta de caso sem identificação do caso." };
      result = await actions.submitCaseForm({ ...base, caseId: item.caseId });
    } else if (item.kind === "caseStart") {
      if (!item.workflowId) return { kind: "rejected", reason: "Coleta de caso sem identificação do workflow." };
      result = await actions.startCase({ ...base, workflowId: item.workflowId });
    } else {
      result = await actions.submitForm(base);
    }
    if (result.ok) return { kind: "sent" };
    if (result.retryable) return { kind: "retry", countsAsFailure: false };
    return { kind: "rejected", reason: result.error };
  } catch {
    return { kind: "retry", countsAsFailure: onLine };
  }
}
