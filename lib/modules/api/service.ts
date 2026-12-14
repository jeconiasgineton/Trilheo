import { db } from "@/lib/db";
import { createTask } from "@/lib/modules/task/service";
import { createTaskSchema } from "@/lib/modules/task/schemas";
import { API_RATE_LIMIT_PER_MINUTE, rateWindowStart } from "@/lib/modules/webhook/events";
import { ApiError } from "./errors";
import {
  generateApiKey,
  hashApiKey,
  scopeAllowsMethod,
  type ApiScope,
} from "./keys";

export { ApiError } from "./errors";

export type AuthenticatedApiKey = {
  keyId: string;
  organizationId: string;
  scope: ApiScope;
};

export async function createApiKey(
  organizationId: string,
  actorId: string | null,
  input: { name: string; scope: ApiScope },
) {
  const { key, prefix } = generateApiKey();
  const row = await db.apiKey.create({
    data: {
      organizationId,
      name: input.name.trim(),
      scope: input.scope,
      prefix,
      keyHash: hashApiKey(key),
      createdById: actorId,
    },
    select: { id: true, name: true, prefix: true, scope: true, createdAt: true },
  });
  // A chave em claro não é guardada: só o hash. Devolvida uma única vez.
  return { ...row, key };
}

export async function listApiKeys(organizationId: string) {
  return db.apiKey.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      prefix: true,
      scope: true,
      createdAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
  });
}

export async function revokeApiKey(organizationId: string, id: string) {
  const { count } = await db.apiKey.updateMany({
    where: { id, organizationId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw new ApiError("Chave não encontrada ou já revogada.", "NOT_FOUND");
}

/**
 * Autentica o token Bearer, checa o escopo do método HTTP e consome uma
 * unidade do limite por minuto. Qualquer falha lança ApiError.
 */
export async function authenticateApiKey(
  rawToken: string | null,
  method: string,
  now: Date = new Date(),
): Promise<AuthenticatedApiKey> {
  if (!rawToken) throw new ApiError("Informe a chave no cabeçalho Authorization: Bearer.", "UNAUTHORIZED");
  const key = await db.apiKey.findFirst({
    where: { keyHash: hashApiKey(rawToken), revokedAt: null },
    select: { id: true, organizationId: true, scope: true },
  });
  if (!key) throw new ApiError("Chave inválida ou revogada.", "UNAUTHORIZED");
  const scope = key.scope as ApiScope;
  if (!scopeAllowsMethod(scope, method)) {
    throw new ApiError("Esta chave não tem permissão de escrita.", "FORBIDDEN");
  }
  await consumeRateLimit(key.id, now);
  return { keyId: key.id, organizationId: key.organizationId, scope };
}

/**
 * Janela fixa de 1 minuto, atômica: primeiro tenta abrir uma janela nova; se
 * não for preciso, incrementa só enquanto a contagem estiver abaixo do limite.
 */
async function consumeRateLimit(keyId: string, now: Date): Promise<void> {
  const windowStart = rateWindowStart(now);
  const opened = await db.apiKey.updateMany({
    where: {
      id: keyId,
      OR: [{ rateWindowStart: null }, { rateWindowStart: { lt: windowStart } }],
    },
    data: { rateWindowStart: windowStart, rateCount: 1, lastUsedAt: now },
  });
  if (opened.count === 1) return;
  const incremented = await db.apiKey.updateMany({
    where: {
      id: keyId,
      rateWindowStart: windowStart,
      rateCount: { lt: API_RATE_LIMIT_PER_MINUTE },
    },
    data: { rateCount: { increment: 1 }, lastUsedAt: now },
  });
  if (incremented.count === 0) {
    throw new ApiError(
      `Limite de ${API_RATE_LIMIT_PER_MINUTE} requisições por minuto excedido.`,
      "RATE_LIMITED",
    );
  }
}

export async function listTasksForApi(organizationId: string, workflowId: string) {
  const list = await db.workflow.findFirst({
    where: { id: workflowId, organizationId },
    select: { id: true },
  });
  if (!list) throw new ApiError("Lista não encontrada.", "NOT_FOUND");
  return db.task.findMany({
    where: { organizationId, workflowId },
    orderBy: { order: "asc" },
    take: 500,
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      startDate: true,
      dueDate: true,
      isMilestone: true,
      assigneeId: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

export async function createTaskForApi(organizationId: string, body: unknown) {
  const parsed = createTaskSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ApiError(
      first ? `${first.path.join(".") || "corpo"}: ${first.message}` : "Corpo inválido.",
      "VALIDATION",
    );
  }
  return createTask(organizationId, parsed.data);
}

export async function listBusinessCasesForApi(organizationId: string) {
  return db.businessCase.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      title: true,
      status: true,
      benefitMonthly: true,
      createdAt: true,
    },
  });
}
