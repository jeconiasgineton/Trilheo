import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { WEBHOOK_EVENTS, isWebhookEvent, type WebhookEvent } from "./events";
import { generateWebhookSecret, signPayload } from "./signature";
import { validateWebhookUrl } from "./url";

export class WebhookError extends Error {
  constructor(
    message: string,
    readonly code: "INVALID_URL" | "INVALID_EVENTS" | "NOT_FOUND" | "INVALID_STATE",
  ) {
    super(message);
    this.name = "WebhookError";
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const WEBHOOK_DELIVERY_TIMEOUT_MS = 5000;
/** Uma entrega reivindicada há mais que isso (processo morreu no meio) pode ser pega de novo. */
const STALE_CLAIM_MS = 5 * 60_000;
const ERROR_MAX_LENGTH = 500;

/**
 * Cria uma entrega PENDING para cada endpoint ativo da organização que assina
 * o evento. Deve rodar DENTRO da transação da mutação: se a mutação der
 * rollback, nenhuma entrega é criada.
 */
export async function enqueueWebhookEvent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
  now: Date = new Date(),
): Promise<number> {
  const endpoints = await tx.webhookEndpoint.findMany({
    where: { organizationId, active: true, events: { has: event } },
    select: { id: true },
  });
  if (endpoints.length === 0) return 0;
  const payload = {
    event,
    occurredAt: now.toISOString(),
    organizationId,
    data,
  } as Prisma.InputJsonObject;
  await tx.webhookDelivery.createMany({
    data: endpoints.map((endpoint) => ({
      organizationId,
      endpointId: endpoint.id,
      event,
      payload,
    })),
  });
  return endpoints.length;
}

export type DispatchResult = { claimed: number; succeeded: number; failed: number };

/**
 * Envia entregas PENDING. A reivindicação é atômica (updateMany condicional):
 * duas chamadas concorrentes não enviam a mesma entrega duas vezes.
 */
export async function dispatchPendingDeliveries(options: {
  organizationId?: string;
  limit?: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  now?: Date;
} = {}): Promise<DispatchResult> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS);
  const rows = await db.webhookDelivery.findMany({
    where: {
      status: "PENDING",
      ...(options.organizationId && { organizationId: options.organizationId }),
      OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: staleBefore } }],
    },
    orderBy: { createdAt: "asc" },
    take: options.limit ?? 50,
    select: { id: true },
  });
  const result: DispatchResult = { claimed: 0, succeeded: 0, failed: 0 };
  for (const row of rows) {
    const outcome = await sendDelivery(row.id, { ...options, now });
    if (outcome === "SKIPPED") continue;
    result.claimed += 1;
    if (outcome === "SUCCESS") result.succeeded += 1;
    else result.failed += 1;
  }
  return result;
}

/** Reenvia uma entrega que falhou (ação manual no painel de integrações). */
export async function redeliverWebhookDelivery(
  organizationId: string,
  id: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike; now?: Date } = {},
): Promise<"SUCCESS" | "FAILED"> {
  const delivery = await db.webhookDelivery.findFirst({
    where: { id, organizationId },
    select: { status: true },
  });
  if (!delivery) throw new WebhookError("Entrega não encontrada.", "NOT_FOUND");
  if (delivery.status !== "FAILED") {
    throw new WebhookError("Só é possível reenviar entregas com falha.", "INVALID_STATE");
  }
  const { count } = await db.webhookDelivery.updateMany({
    where: { id, organizationId, status: "FAILED" },
    data: { status: "PENDING", lastAttemptAt: null, error: null, responseCode: null },
  });
  if (count === 0) throw new WebhookError("Esta entrega já está sendo reenviada.", "INVALID_STATE");
  const outcome = await sendDelivery(id, { ...options, now: options.now ?? new Date() });
  return outcome === "SUCCESS" ? "SUCCESS" : "FAILED";
}

async function sendDelivery(
  id: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike; now?: Date },
): Promise<"SUCCESS" | "FAILED" | "SKIPPED"> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS);
  const claim = await db.webhookDelivery.updateMany({
    where: {
      id,
      status: "PENDING",
      OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: staleBefore } }],
    },
    data: { lastAttemptAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) return "SKIPPED";

  const delivery = await db.webhookDelivery.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      event: true,
      payload: true,
      endpoint: { select: { url: true, secret: true, active: true } },
    },
  });

  if (!delivery.endpoint.active) {
    await db.webhookDelivery.update({
      where: { id },
      data: { status: "FAILED", error: "Endpoint desativado." },
    });
    return "FAILED";
  }

  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(now.getTime() / 1000);
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  try {
    const response = await fetchImpl(delivery.endpoint.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "Trilheo-Webhooks",
        "trilheo-event": delivery.event,
        "trilheo-delivery": delivery.id,
        "trilheo-signature": signPayload(delivery.endpoint.secret, timestamp, body),
      },
      body,
      // Redirecionamento não é seguido: o destino pode ser outro host.
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? WEBHOOK_DELIVERY_TIMEOUT_MS),
    });
    const ok = response.status >= 200 && response.status < 300;
    await db.webhookDelivery.update({
      where: { id },
      data: {
        status: ok ? "SUCCESS" : "FAILED",
        responseCode: response.status,
        error: ok ? null : `HTTP ${response.status}`,
      },
    });
    return ok ? "SUCCESS" : "FAILED";
  } catch (err) {
    const message = (err instanceof Error ? err.message : "Falha de rede").slice(0, ERROR_MAX_LENGTH);
    await db.webhookDelivery.update({
      where: { id },
      data: { status: "FAILED", responseCode: null, error: message },
    });
    return "FAILED";
  }
}

export type CreatedWebhookEndpoint = {
  id: string;
  url: string;
  events: string[];
  /** Mostrado uma única vez, na criação. Fica guardado em claro no banco porque é preciso para assinar cada entrega. */
  secret: string;
};

export function parseWebhookEvents(raw: unknown): WebhookEvent[] {
  if (!Array.isArray(raw)) throw new WebhookError("Escolha ao menos um evento.", "INVALID_EVENTS");
  const unique = [...new Set(raw.map((v) => String(v)))];
  if (unique.length === 0 || !unique.every(isWebhookEvent)) {
    throw new WebhookError(
      `Eventos inválidos. Use: ${WEBHOOK_EVENTS.join(", ")}.`,
      "INVALID_EVENTS",
    );
  }
  return unique as WebhookEvent[];
}

export async function createWebhookEndpoint(
  organizationId: string,
  actorId: string | null,
  input: { url: string; events: unknown },
): Promise<CreatedWebhookEndpoint> {
  const urlError = validateWebhookUrl(input.url);
  if (urlError) throw new WebhookError(urlError, "INVALID_URL");
  const events = parseWebhookEvents(input.events);
  const secret = generateWebhookSecret();
  const endpoint = await db.webhookEndpoint.create({
    data: {
      organizationId,
      url: input.url.trim(),
      events,
      secret,
      createdById: actorId,
    },
    select: { id: true, url: true, events: true },
  });
  return { ...endpoint, secret };
}

export async function listWebhookEndpoints(organizationId: string) {
  return db.webhookEndpoint.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    select: { id: true, url: true, events: true, active: true, createdAt: true },
  });
}

export async function setWebhookEndpointActive(organizationId: string, id: string, active: boolean) {
  const { count } = await db.webhookEndpoint.updateMany({
    where: { id, organizationId },
    data: { active },
  });
  if (count === 0) throw new WebhookError("Endpoint não encontrado.", "NOT_FOUND");
}

export async function deleteWebhookEndpoint(organizationId: string, id: string) {
  const { count } = await db.webhookEndpoint.deleteMany({ where: { id, organizationId } });
  if (count === 0) throw new WebhookError("Endpoint não encontrado.", "NOT_FOUND");
}

export async function listWebhookDeliveries(organizationId: string, take = 50) {
  return db.webhookDelivery.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      event: true,
      status: true,
      attempts: true,
      responseCode: true,
      error: true,
      lastAttemptAt: true,
      createdAt: true,
      endpoint: { select: { url: true } },
    },
  });
}

/**
 * Tenta enviar o que está pendente logo após uma mutação, sem nunca fazer a
 * ação do usuário falhar. O cron diário é a rede de segurança.
 */
export async function dispatchAfterMutation(organizationId: string): Promise<void> {
  try {
    await dispatchPendingDeliveries({ organizationId, limit: 10, timeoutMs: 3000 });
  } catch (err) {
    console.error("[webhook] envio pós-mutação falhou", err);
  }
}

/** Aguarda a mutação e tenta enviar as entregas geradas por ela. */
export async function dispatchAfter<T>(organizationId: string, result: Promise<T>): Promise<T> {
  const value = await result;
  await dispatchAfterMutation(organizationId);
  return value;
}
