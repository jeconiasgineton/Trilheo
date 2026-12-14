/**
 * Fila offline de coleta, guardada em IndexedDB (no navegador ou no app).
 *
 * - Cada item pertence a um dono (`ownerKey` = organização + usuário), para
 *   que outra pessoa que entre no mesmo aparelho não envie coletas alheias.
 * - Itens recusados de forma definitiva pelo servidor ficam com
 *   `status: "rejected"` e um motivo, para o usuário decidir (tentar de novo
 *   ou descartar) em vez de sumirem ou ficarem reenviando para sempre.
 * - IndexedDB aceita fotos em base64 de vários MB (localStorage tem ~5 MB).
 *   Falhas de gravação são propagadas: quem chama mostra o erro e mantém
 *   os dados na tela.
 */

const DB_NAME = "trilheo-offline";
const DB_VERSION = 1;
const STORE = "submissions";

export type QueueStatus = "pending" | "rejected";
/** Tipo do envio: formulário avulso (padrão, inclusive para itens antigos), caso existente ou caso novo. */
export type QueueKind = "form" | "caseStage" | "caseStart";

export type QueuedSubmission = {
  queueId: string;
  ownerKey: string;
  templateId: string;
  templateTitle: string;
  answers: Record<string, unknown>;
  clientSubmittedAt: string;
  createdAt: string;
  status: QueueStatus;
  kind?: QueueKind;
  /** Preenchido quando kind = "caseStage". */
  taskId?: string;
  /** Preenchido quando kind = "caseStart". */
  workflowId?: string;
  reason?: string;
  /** Falhas transitórias com rede disponível (ver flushPendingQueue). */
  attempts?: number;
};

export type NewQueuedSubmission = Pick<
  QueuedSubmission,
  "ownerKey" | "templateId" | "templateTitle" | "answers" | "clientSubmittedAt"
> &
  Partial<Pick<QueuedSubmission, "kind" | "taskId" | "workflowId">>;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste navegador."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "queueId" });
        store.createIndex("ownerKey", "ownerKey", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha ao abrir o armazenamento local."));
    request.onblocked = () => reject(new Error("Armazenamento local bloqueado."));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      let result: T;
      request.onsuccess = () => {
        result = request.result;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao gravar a coleta no aparelho."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao gravar a coleta no aparelho."));
    });
  } finally {
    db.close();
  }
}

export async function enqueueSubmission(item: NewQueuedSubmission): Promise<QueuedSubmission> {
  const row: QueuedSubmission = {
    ...item,
    queueId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    createdAt: new Date().toISOString(),
    status: "pending",
    attempts: 0,
  };
  await withStore("readwrite", (store) => store.add(row));
  return row;
}

export async function listQueue(ownerKey: string): Promise<QueuedSubmission[]> {
  const rows = await withStore<QueuedSubmission[]>("readonly", (store) =>
    store.index("ownerKey").getAll(IDBKeyRange.only(ownerKey)),
  );
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function putQueued(item: QueuedSubmission): Promise<void> {
  await withStore("readwrite", (store) => store.put(item));
}

export async function removeFromQueue(queueId: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(queueId));
}
