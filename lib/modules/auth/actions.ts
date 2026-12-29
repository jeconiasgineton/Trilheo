"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import {
  canChangeRole,
  requirePermission,
  type Role,
} from "@/lib/modules/permissions";
import * as service from "./service";
import { AuthError } from "./service";
import { changeRoleSchema, signupSchema } from "./schemas";
import { sendVerificationEmail } from "./verification";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function withSession<T>(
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
    if (err instanceof AuthError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

/** Signup não tem sessão prévia — cria Organization + User(OWNER) direto. */
export async function signupAction(formData: unknown): Promise<ActionResult<{ organizationSlug: string }>> {
  const parsed = signupSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  try {
    const { organization, user } = await service.createOrganizationWithOwner(parsed.data);
    // Confirmação de e-mail: a conta fica pendente até o link ser usado.
    await sendVerificationEmail(user, process.env.NEXTAUTH_URL ?? "http://localhost:3000");
    return { ok: true, data: { organizationSlug: organization.slug } };
  } catch (err) {
    if (err instanceof AuthError) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}

export async function changeRoleAction(formData: unknown) {
  const parsed = changeRoleSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async ({ organizationId, role }) => {
    const members = await service.listOrganizationMembers(organizationId);
    const target = members.find((m) => m.id === parsed.data.memberId);
    if (!target) {
      throw new AuthError("Membro não encontrado.", "NOT_FOUND");
    }
    if (!canChangeRole(role, target.role, parsed.data.role)) {
      return null; // sinaliza erro de permissão abaixo
    }
    return service.changeMemberRole(organizationId, parsed.data.memberId, parsed.data.role);
  }).then((result) => {
    if (result.ok && result.data === null) {
      return { ok: false as const, error: "Você não tem permissão para essa alteração de papel." };
    }
    return result;
  });
}

export async function removeMemberAction(memberId: string) {
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "member:remove");
    return service.removeMember(organizationId, memberId);
  });
}
