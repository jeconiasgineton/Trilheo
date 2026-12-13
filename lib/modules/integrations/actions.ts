"use server";

import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/modules/auth";
import { requirePermission, type Role } from "@/lib/modules/permissions";
import { ApiError } from "@/lib/modules/api/errors";
import { createApiKey, revokeApiKey } from "@/lib/modules/api/service";
import { API_SCOPES } from "@/lib/modules/api/keys";
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  redeliverWebhookDelivery,
  setWebhookEndpointActive,
  WebhookError,
} from "@/lib/modules/webhook/service";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const createKeySchema = z.object({
  name: z.string().trim().min(1, "Dê um nome à chave.").max(80),
  scope: z.enum(API_SCOPES),
});

const createEndpointSchema = z.object({
  url: z.string().trim().min(1, "Informe o endereço do webhook.").max(2048),
  events: z.array(z.string()).min(1, "Escolha ao menos um evento."),
});

async function withAdmin<T>(
  run: (session: { organizationId: string; role: Role; id: string }) => Promise<T>,
): Promise<ActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return { ok: false, error: "Sessão expirada. Faça login novamente." };
  }
  try {
    const data = await run(session.user);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof ApiError || err instanceof WebhookError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

/** Cria uma chave de API. A chave em claro vem no resultado e não é guardada. */
export async function createApiKeyAction(formData: unknown) {
  const parsed = createKeySchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withAdmin(({ organizationId, role, id }) => {
    requirePermission(role, "apikey:manage");
    return createApiKey(organizationId, id, parsed.data);
  });
}

export async function revokeApiKeyAction(id: string) {
  return withAdmin(({ organizationId, role }) => {
    requirePermission(role, "apikey:manage");
    return revokeApiKey(organizationId, id);
  });
}

/** Cria um endpoint de webhook. O segredo de assinatura vem no resultado, uma única vez. */
export async function createWebhookEndpointAction(formData: unknown) {
  const parsed = createEndpointSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withAdmin(({ organizationId, role, id }) => {
    requirePermission(role, "webhook:manage");
    return createWebhookEndpoint(organizationId, id, parsed.data);
  });
}

export async function setWebhookEndpointActiveAction(id: string, active: boolean) {
  return withAdmin(({ organizationId, role }) => {
    requirePermission(role, "webhook:manage");
    return setWebhookEndpointActive(organizationId, id, active);
  });
}

export async function deleteWebhookEndpointAction(id: string) {
  return withAdmin(({ organizationId, role }) => {
    requirePermission(role, "webhook:manage");
    return deleteWebhookEndpoint(organizationId, id);
  });
}

export async function redeliverWebhookDeliveryAction(id: string) {
  return withAdmin(({ organizationId, role }) => {
    requirePermission(role, "webhook:manage");
    return redeliverWebhookDelivery(organizationId, id);
  });
}
