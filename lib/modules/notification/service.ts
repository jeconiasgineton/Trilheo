import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** Cliente de transação do Prisma: avisos são gravados junto com a ação que os causa. */
export type NotificationTx = Prisma.TransactionClient;

export type NotificationKind = "MENTION" | "ASSIGNED" | "TASK_COMMENT";

/**
 * Quem pode receber aviso: membro da organização com papel diferente de
 * CONVIDADO. Convidado não recebe aviso (não atua em tarefas nem ideias).
 * Quem não é da organização nunca entra aqui.
 */
export async function eligibleMembers(
  tx: NotificationTx | typeof db,
  organizationId: string,
): Promise<{ id: string; name: string | null; email: string }[]> {
  const rows = await tx.organizationMember.findMany({
    where: { organizationId, role: { not: "CONVIDADO" } },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  return rows.map((r) => r.user);
}

export type NotifyInput = {
  organizationId: string;
  recipientIds: string[];
  kind: NotificationKind;
  entityType: "TASK" | "IDEA" | "BUSINESS_CASE";
  entityId: string;
  actorId: string | null;
  message: string;
};

/**
 * Grava um aviso por destinatário. Remove duplicados e quem fez a ação
 * (ninguém avisa a si mesmo) e quem não é elegível na organização.
 * Devolve quantos avisos foram gravados.
 */
export async function notify(tx: NotificationTx, input: NotifyInput): Promise<number> {
  const unique = [...new Set(input.recipientIds)].filter((id) => id !== input.actorId);
  if (unique.length === 0) return 0;

  const eligible = new Set(
    (await eligibleMembers(tx, input.organizationId)).map((m) => m.id),
  );
  const recipients = unique.filter((id) => eligible.has(id));
  if (recipients.length === 0) return 0;

  const result = await tx.notification.createMany({
    data: recipients.map((recipientId) => ({
      organizationId: input.organizationId,
      recipientId,
      kind: input.kind,
      entityType: input.entityType,
      entityId: input.entityId,
      actorId: input.actorId,
      message: input.message,
    })),
  });
  return result.count;
}

export async function countUnreadNotifications(organizationId: string, userId: string): Promise<number> {
  return db.notification.count({
    where: { organizationId, recipientId: userId, readAt: null },
  });
}

export function listNotifications(organizationId: string, userId: string, limit = 50) {
  return db.notification.findMany({
    where: { organizationId, recipientId: userId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      kind: true,
      entityType: true,
      entityId: true,
      message: true,
      readAt: true,
      createdAt: true,
      actor: { select: { id: true, name: true, email: true } },
    },
  });
}

/** Marca um aviso como lido. Só o próprio destinatário, na própria organização. */
export async function markNotificationRead(organizationId: string, userId: string, id: string) {
  await db.notification.updateMany({
    where: { id, organizationId, recipientId: userId, readAt: null },
    data: { readAt: new Date() },
  });
}

export async function markAllNotificationsRead(organizationId: string, userId: string) {
  const { count } = await db.notification.updateMany({
    where: { organizationId, recipientId: userId, readAt: null },
    data: { readAt: new Date() },
  });
  return count;
}
