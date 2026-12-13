"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import * as service from "./service";

export type NotificationActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Avisos só podem ser lidos e marcados pela própria pessoa, na própria organização. */
async function withSession<T>(
  run: (session: { organizationId: string; id: string }) => Promise<T>,
): Promise<NotificationActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return { ok: false, error: "Sessão expirada. Faça login novamente." };
  }
  const data = await run({ organizationId: session.user.organizationId, id: session.user.id });
  return { ok: true, data };
}

export async function markNotificationReadAction(id: string) {
  return withSession(({ organizationId, id: userId }) =>
    service.markNotificationRead(organizationId, userId, id),
  );
}

export async function markAllNotificationsReadAction() {
  return withSession(({ organizationId, id: userId }) =>
    service.markAllNotificationsRead(organizationId, userId),
  );
}
