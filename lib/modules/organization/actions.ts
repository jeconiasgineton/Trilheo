"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import type { Role } from "@/lib/modules/permissions";
import * as service from "./service";
import { OrganizationError, organizationNameSchema } from "./service";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function withSession<T>(
  run: (session: { organizationId: string; role: Role; id: string }) => Promise<T>,
): Promise<ActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { ok: false, error: "Sessão expirada. Faça login novamente." };
  try {
    return { ok: true, data: await run(session.user) };
  } catch (err) {
    if (err instanceof OrganizationError) return { ok: false, error: err.message };
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    if (err instanceof Error && err.name === "ZodError") {
      return { ok: false, error: "Nome inválido." };
    }
    throw err;
  }
}

/** Cria uma organização nova em que a pessoa é OWNER. A troca de organização ativa é feita pelo cliente. */
export async function createOrganizationAction(name: string) {
  const parsed = organizationNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Nome inválido." };
  return withSession(async ({ id }) => {
    const created = await service.createOrganizationForUser(id, parsed.data);
    return { id: created.id, slug: created.slug, name: created.name };
  });
}

export async function renameOrganizationAction(name: string) {
  const parsed = organizationNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Nome inválido." };
  return withSession(({ organizationId, role }) => service.renameOrganization(organizationId, { role }, parsed.data));
}

export async function leaveOrganizationAction(organizationId: string) {
  return withSession(async ({ id }) => {
    await service.leaveOrganization(organizationId, id);
    return { left: true };
  });
}
