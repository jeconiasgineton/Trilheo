import type { QueuedSubmission } from "./offline-form-queue";

/** Falhas transitórias (com rede) seguidas até o item virar "recusado". */
export const MAX_TRANSIENT_ATTEMPTS = 5;

export type SendOutcome =
  | { kind: "sent" }
  /** Servidor recusou de forma definitiva (regra, permissão, formulário inativo…). */
  | { kind: "rejected"; reason: string }
  /**
   * Não foi possível enviar agora. `countsAsFailure` é true quando há rede
   * (falha que não é só falta de conexão); só essas contam para o limite.
   */
  | { kind: "retry"; countsAsFailure: boolean };

export type QueueStore = {
  remove(queueId: string): Promise<void>;
  save(item: QueuedSubmission): Promise<void>;
};

export type FlushSummary = { sent: number; rejected: number; stoppedEarly: boolean };

/**
 * Envia os itens pendentes em ordem. Para na primeira falha transitória
 * (a rede provavelmente caiu; não adianta insistir). Itens já recusados
 * não são reenviados automaticamente.
 */
export async function flushPendingQueue(
  items: QueuedSubmission[],
  send: (item: QueuedSubmission) => Promise<SendOutcome>,
  store: QueueStore,
): Promise<FlushSummary> {
  let sent = 0;
  let rejected = 0;
  for (const item of items) {
    if (item.status !== "pending") continue;
    const outcome = await send(item);
    if (outcome.kind === "sent") {
      await store.remove(item.queueId);
      sent++;
      continue;
    }
    if (outcome.kind === "rejected") {
      await store.save({ ...item, status: "rejected", reason: outcome.reason });
      rejected++;
      continue;
    }
    if (!outcome.countsAsFailure) {
      return { sent, rejected, stoppedEarly: true };
    }
    const attempts = (item.attempts ?? 0) + 1;
    if (attempts >= MAX_TRANSIENT_ATTEMPTS) {
      await store.save({
        ...item,
        status: "rejected",
        attempts,
        reason: "Falhou repetidas vezes com a conexão ativa. Verifique a coleta (ex.: tamanho das fotos) e tente de novo.",
      });
      rejected++;
      continue;
    }
    await store.save({ ...item, attempts });
    return { sent, rejected, stoppedEarly: true };
  }
  return { sent, rejected, stoppedEarly: false };
}
