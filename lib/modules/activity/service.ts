import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { RecordActivityInput } from "./constants";

/** Cliente de transação do Prisma. Eventos são gravados dentro da mesma transação da ação. */
export type ActivityTx = Prisma.TransactionClient;

/**
 * Grava um evento de atividade. Deve ser chamada com o `tx` da transação
 * que faz a mudança: se a ação falhar, o evento some junto (sem evento órfão).
 */
export async function recordActivity(tx: ActivityTx, input: RecordActivityInput): Promise<void> {
  await tx.activityEvent.create({
    data: {
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      actorId: input.actorId ?? null,
      action: input.action,
      payload: input.payload ?? undefined,
    },
  });
}

/**
 * Linha do tempo de uma ideia: eventos da própria ideia e dos business cases
 * dela. Sempre filtrado pela organização. Ideia de outra organização devolve
 * lista vazia (a página já verifica a ideia antes).
 */
export async function listActivityForIdea(organizationId: string, ideaId: string, limit = 200) {
  const businessCases = await db.businessCase.findMany({
    where: { organizationId, ideaId },
    select: { id: true, title: true },
  });
  const bcIds = businessCases.map((bc) => bc.id);
  const titles = new Map(businessCases.map((bc) => [bc.id, bc.title]));

  const events = await db.activityEvent.findMany({
    where: {
      organizationId,
      OR: [
        { entityType: "IDEA", entityId: ideaId },
        ...(bcIds.length > 0 ? [{ entityType: "BUSINESS_CASE", entityId: { in: bcIds } }] : []),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { actor: { select: { id: true, name: true, email: true } } },
  });

  return events.map((event) => ({
    id: event.id,
    entityType: event.entityType,
    entityId: event.entityId,
    entityTitle: event.entityType === "BUSINESS_CASE" ? titles.get(event.entityId) ?? null : null,
    action: event.action,
    payload: (event.payload as Record<string, string | number | boolean | null> | null) ?? null,
    actorId: event.actorId,
    actorName: event.actor?.name ?? event.actor?.email ?? null,
    createdAt: event.createdAt,
  }));
}
