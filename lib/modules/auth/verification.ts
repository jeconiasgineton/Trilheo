import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { isEmailConfigured, sendEmail, EmailError } from "@/lib/modules/email/service";
import { EMAIL_VERIFICATION_SUBJECT, emailVerificationContent } from "@/lib/modules/email/templates";

export const VERIFICATION_TTL_HOURS = 24;

/** Hash SHA-256 de um token: o banco guarda só o hash, nunca o token. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Token aleatório para links de convite e de confirmação. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * A confirmação de e-mail só bloqueia o painel quando há serviço de e-mail
 * configurado. Sem ele, a pessoa não teria como confirmar e ficaria trancada.
 */
export function emailConfirmationRequired(user: { emailVerifiedAt: Date | null }): boolean {
  return isEmailConfigured() && user.emailVerifiedAt === null;
}

/** Gera um novo token de confirmação para o usuário (invalida o anterior) e devolve o token em claro. */
export async function issueEmailVerification(userId: string): Promise<string> {
  const token = newToken();
  await db.user.update({
    where: { id: userId },
    data: {
      emailVerifyTokenHash: hashToken(token),
      emailVerifyExpiresAt: new Date(Date.now() + VERIFICATION_TTL_HOURS * 3_600_000),
    },
  });
  return token;
}

export type VerifyEmailResult = { ok: true } | { ok: false; reason: "invalid" | "expired" };

/** Confirma o e-mail pelo token. O token vale uma vez. */
export async function consumeEmailVerification(token: string): Promise<VerifyEmailResult> {
  const user = await db.user.findUnique({ where: { emailVerifyTokenHash: hashToken(token) } });
  if (!user) return { ok: false, reason: "invalid" };
  if (!user.emailVerifyExpiresAt || user.emailVerifyExpiresAt < new Date()) {
    return { ok: false, reason: "expired" };
  }
  await db.user.update({
    where: { id: user.id },
    data: {
      emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      emailVerifyTokenHash: null,
      emailVerifyExpiresAt: null,
    },
  });
  return { ok: true };
}

/**
 * Envia o e-mail de confirmação. Devolve `sent: false` quando não há serviço
 * de e-mail ou o envio falha; quem chama decide o que mostrar.
 */
export async function sendVerificationEmail(
  user: { id: string; email: string; name: string | null },
  baseUrl: string,
): Promise<{ sent: boolean }> {
  const token = await issueEmailVerification(user.id);
  if (!isEmailConfigured()) return { sent: false };
  const verifyUrl = `${baseUrl}/verificar-email/${token}`;
  const { html, text } = emailVerificationContent({
    name: user.name,
    verifyUrl,
    expiresInHours: VERIFICATION_TTL_HOURS,
  });
  try {
    await sendEmail({ to: user.email, subject: EMAIL_VERIFICATION_SUBJECT, html, text });
    return { sent: true };
  } catch (err) {
    if (!(err instanceof EmailError)) throw err;
    return { sent: false };
  }
}
