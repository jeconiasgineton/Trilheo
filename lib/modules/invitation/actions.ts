"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { db } from "@/lib/db";
import { sendVerificationEmail } from "@/lib/modules/auth/verification";
import type { Role } from "@/lib/modules/permissions";
import { isEmailConfigured, sendEmail, EmailError } from "@/lib/modules/email/service";
import { invitationEmailContent, invitationEmailSubject } from "@/lib/modules/email/templates";
import * as service from "./service";
import { InvitationError } from "./service";
import { createInvitationSchema, invitationSignupSchema } from "./schemas";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

function baseUrl(): string {
  return process.env.NEXTAUTH_URL ?? "http://localhost:3000";
}

async function withSession<T>(
  run: (session: { organizationId: string; role: Role; id: string; email?: string | null }) => Promise<T>,
): Promise<ActionResult<T>> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { ok: false, error: "Sessão expirada. Faça login novamente." };
  try {
    return { ok: true, data: await run(session.user) };
  } catch (err) {
    if (err instanceof InvitationError) return { ok: false, error: err.message };
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

/**
 * Qualquer membro convida por e-mail. Com e-mail configurado, o convite sai por
 * e-mail. Sem ele, o link volta para quem convidou copiar e enviar.
 */
export async function createInvitationAction(formData: unknown) {
  const parsed = createInvitationSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async ({ organizationId, id, role }) => {
    const created = await service.createInvitation(organizationId, { userId: id, role }, parsed.data.email);
    const acceptUrl = `${baseUrl()}/convite/${created.token}`;
    let emailSent = false;
    if (isEmailConfigured()) {
      try {
        const { html, text } = invitationEmailContent({
          organizationName: created.organizationName,
          inviterName: created.inviterName,
          acceptUrl,
          expiresInDays: service.INVITATION_TTL_DAYS,
        });
        await sendEmail({
          to: created.email,
          subject: invitationEmailSubject(created.organizationName),
          html,
          text,
        });
        emailSent = true;
      } catch (err) {
        if (!(err instanceof EmailError)) throw err;
      }
    }
    return { email: created.email, emailSent, acceptUrl: emailSent ? null : acceptUrl };
  });
}

export async function revokeInvitationAction(id: string) {
  return withSession(({ organizationId, id: userId, role }) =>
    service.revokeInvitation(organizationId, { userId, role }, id),
  );
}

/** Aceite de convite por quem já está logado com o e-mail convidado. */
export async function acceptInvitationAction(token: string) {
  return withSession(({ id, email }) => service.acceptInvitation(token, { userId: id, email: email ?? "" }));
}

/** Cadastro por convite (sem sessão). Envia a confirmação de e-mail. */
export async function signupInvitationAction(formData: unknown) {
  const parsed = invitationSignupSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  try {
    const { user, organizationSlug } = await service.signupViaInvitation(parsed.data);
    await sendVerificationEmail(user, baseUrl());
    return { ok: true as const, data: { email: user.email, organizationSlug } };
  } catch (err) {
    if (err instanceof InvitationError) return { ok: false as const, error: err.message };
    throw err;
  }
}

/** Reenvia a confirmação para a conta logada ainda não confirmada. */
export async function resendVerificationAction() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { ok: false as const, error: "Sessão expirada. Faça login novamente." };
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, name: true, emailVerifiedAt: true },
  });
  if (!user) return { ok: false as const, error: "Conta não encontrada." };
  if (user.emailVerifiedAt) return { ok: true as const, data: { sent: false, alreadyVerified: true } };
  const result = await sendVerificationEmail(user, baseUrl());
  return { ok: true as const, data: { sent: result.sent, alreadyVerified: false } };
}
