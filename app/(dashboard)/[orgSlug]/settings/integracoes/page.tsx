import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { listApiKeys } from "@/lib/modules/api/service";
import { listWebhookDeliveries, listWebhookEndpoints } from "@/lib/modules/webhook/service";
import { IntegrationsClient } from "./integrations-client";

export const dynamic = "force-dynamic";

export default async function IntegracoesPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  if (!can(session.user.role, "apikey:manage")) {
    return <p className="text-sm text-muted-foreground">Apenas administradores acessam as integrações.</p>;
  }
  const organizationId = session.user.organizationId;
  const [keys, endpoints, deliveries] = await Promise.all([
    listApiKeys(organizationId),
    listWebhookEndpoints(organizationId),
    listWebhookDeliveries(organizationId, 30),
  ]);

  return (
    <IntegrationsClient
      keys={keys.map((k) => ({
        id: k.id,
        name: k.name,
        prefix: k.prefix,
        scope: k.scope as "READ" | "WRITE",
        createdAt: k.createdAt.toISOString(),
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revoked: k.revokedAt !== null,
      }))}
      endpoints={endpoints.map((e) => ({
        id: e.id,
        url: e.url,
        events: e.events,
        active: e.active,
      }))}
      deliveries={deliveries.map((d) => ({
        id: d.id,
        event: d.event,
        status: d.status,
        attempts: d.attempts,
        responseCode: d.responseCode,
        error: d.error,
        createdAt: d.createdAt.toISOString(),
        url: d.endpoint.url,
      }))}
    />
  );
}
