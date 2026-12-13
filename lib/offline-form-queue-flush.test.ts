import { describe, expect, it } from "vitest";
import type { QueuedSubmission } from "./offline-form-queue";
import { flushPendingQueue, MAX_TRANSIENT_ATTEMPTS, type SendOutcome } from "./offline-form-queue-flush";

function item(id: string, patch: Partial<QueuedSubmission> = {}): QueuedSubmission {
  return {
    queueId: id,
    ownerKey: "org:user",
    templateId: "t1",
    templateTitle: "Portaria",
    answers: {},
    clientSubmittedAt: "2026-12-13T10:00:00.000Z",
    createdAt: "2026-12-13T10:00:00.000Z",
    status: "pending",
    attempts: 0,
    ...patch,
  };
}

function memoryStore(initial: QueuedSubmission[]) {
  const rows = new Map(initial.map((i) => [i.queueId, i]));
  return {
    rows,
    store: {
      async remove(id: string) {
        rows.delete(id);
      },
      async save(i: QueuedSubmission) {
        rows.set(i.queueId, i);
      },
    },
  };
}

describe("flushPendingQueue", () => {
  it("envia e remove os itens aceitos, na ordem", async () => {
    const calls: string[] = [];
    const { store, rows } = memoryStore([item("a"), item("b")]);
    const result = await flushPendingQueue(
      [item("a"), item("b")],
      async (i) => {
        calls.push(i.queueId);
        return { kind: "sent" };
      },
      store,
    );
    expect(calls).toEqual(["a", "b"]);
    expect(result).toEqual({ sent: 2, rejected: 0, stoppedEarly: false });
    expect(rows.size).toBe(0);
  });

  it("marca como recusado quando o servidor rejeita de forma definitiva, e segue", async () => {
    const { store, rows } = memoryStore([item("a"), item("b")]);
    const result = await flushPendingQueue(
      [item("a"), item("b")],
      async (i): Promise<SendOutcome> =>
        i.queueId === "a" ? { kind: "rejected", reason: "Formulário desativado." } : { kind: "sent" },
      store,
    );
    expect(result).toEqual({ sent: 1, rejected: 1, stoppedEarly: false });
    expect(rows.get("a")).toMatchObject({ status: "rejected", reason: "Formulário desativado." });
    expect(rows.has("b")).toBe(false);
  });

  it("para na primeira falha sem rede e não conta tentativa", async () => {
    const { store, rows } = memoryStore([item("a"), item("b")]);
    const result = await flushPendingQueue(
      [item("a"), item("b")],
      async () => ({ kind: "retry", countsAsFailure: false }),
      store,
    );
    expect(result.stoppedEarly).toBe(true);
    expect(rows.get("a")).toMatchObject({ status: "pending", attempts: 0 });
    expect(rows.get("b")).toMatchObject({ status: "pending" });
  });

  it("conta falhas com rede e recusa o item após o limite (não trava a fila para sempre)", async () => {
    let current = item("a", { attempts: MAX_TRANSIENT_ATTEMPTS - 2 });
    const { store, rows } = memoryStore([current]);
    const send = async (): Promise<SendOutcome> => ({ kind: "retry", countsAsFailure: true });

    await flushPendingQueue([current], send, store);
    current = rows.get("a")!;
    expect(current).toMatchObject({ status: "pending", attempts: MAX_TRANSIENT_ATTEMPTS - 1 });

    await flushPendingQueue([current], send, store);
    expect(rows.get("a")).toMatchObject({ status: "rejected" });
    expect(rows.get("a")!.reason).toMatch(/repetidas vezes/);
  });

  it("não reenvia itens já recusados", async () => {
    let calls = 0;
    const { store } = memoryStore([]);
    await flushPendingQueue(
      [item("a", { status: "rejected", reason: "x" })],
      async () => {
        calls++;
        return { kind: "sent" };
      },
      store,
    );
    expect(calls).toBe(0);
  });
});
