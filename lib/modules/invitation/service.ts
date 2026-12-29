import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { requirePermission, type Role } from "@/lib/modules/permissions";
import { hashToken, newToken } from "@/lib/modules/auth/verification";

export const INVITATION_TTL_DAYS = 7;

export class InvitationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "NOT_FOUND"
      | "INVALID"
      | "EXPIRED"
      | "USED"
      | "REVOKED"
      | "ALREADY_MEMBER"
      | "EMAIL_MISMATCH"
      | "ACCOUNT_EXISTS",
  ) {
    super(message);
    this.name = "InvitationError";
  }
}

type Viewer = { userId: string; role: Role };

/**
 * Cria um convite. Qualquer membro pode convidar; o papel do convidado é sempre
 * CONVIDADO. Um convite anterior, ainda pendente para o mesmo e-mail, é revogado.
 * Devolve o token em claro uma única vez, para o e-mail (ou para copiar, sem e-mail).
 */
export async function createInvitation(organizationId: string, viewer: Viewer, rawEmail: string) {
  requirePermission(viewer.role, "invitation:create");
  const email = rawEmail.trim().toLowerCase();

  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    const already = await db.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId: existing.id } },
      select: { id: true },
    });
    if (already) throw new InvitationError("Esta pessoa já faz parte da organização.", "ALREADY_MEMBER");
  }

  const [organization, inviter] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true, slug: true } }),
    db.user.findUnique({ where: { id: viewer.userId }, select: { name: true, email: true } }),
  ]);

  const token = newToken();
  await db.$transaction(async (tx) => {
    await tx.invitation.updateMany({
      where: { organizationId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.invitation.create({
      data: {
        organizationId,
        email,
        tokenHash: hashToken(token),
        invitedById: viewer.userId,
        expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000),
      },
    });
  });

  return {
    token,
    email,
    organizationName: organization.name,
    organizationSlug: organization.slug,
    inviterName: inviter?.name ?? inviter?.email ?? "Alguém",
  };
}

/** Convites pendentes da organização (ainda não aceitos, não revogados e não vencidos). */
export function listPendingInvitations(organizationId: string) {
  return db.invitation.findMany({
    where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      createdAt: true,
      expiresAt: true,
      invitedById: true,
      invitedBy: { select: { name: true, email: true } },
    },
  });
}

/** Quem convidou revoga o próprio convite; de outra pessoa, só ADMIN e OWNER. */
export async function revokeInvitation(organizationId: string, viewer: Viewer, id: string) {
  const invitation = await db.invitation.findFirst({ where: { id, organizationId }, select: { id: true, invitedById: true } });
  if (!invitation) throw new InvitationError("Convite não encontrado.", "NOT_FOUND");
  if (invitation.invitedById !== viewer.userId) requirePermission(viewer.role, "invitation:manage");
  await db.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
}

export type InvitationStatus = "valid" | "invalid" | "expired" | "used" | "revoked";

/** Situação de um link de convite, sem revelar nada além do necessário para a tela de aceite. */
export async function findInvitationByToken(token: string) {
  const invitation = await db.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      organizationId: true,
      email: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      organization: { select: { name: true, slug: true } },
    },
  });
  if (!invitation) return { status: "invalid" as InvitationStatus, invitation: null };
  let status: InvitationStatus = "valid";
  if (invitation.revokedAt) status = "revoked";
  else if (invitation.acceptedAt) status = "used";
  else if (invitation.expiresAt < new Date()) status = "expired";
  return { status, invitation };
}

function errorFor(status: InvitationStatus): InvitationError {
  switch (status) {
    case "expired":
      return new InvitationError("Este convite expirou. Peça um novo convite.", "EXPIRED");
    case "used":
      return new InvitationError("Este convite já foi aceito.", "USED");
    case "revoked":
      return new InvitationError("Este convite foi cancelado.", "REVOKED");
    default:
      return new InvitationError("Convite inválido.", "INVALID");
  }
}

/** Aceite por quem já tem conta. O e-mail da conta precisa ser o convidado. */
export async function acceptInvitation(token: string, viewer: { userId: string; email: string }) {
  const { status, invitation } = await findInvitationByToken(token);
  if (status !== "valid" || !invitation) throw errorFor(status);
  if (invitation.email !== viewer.email.trim().toLowerCase()) {
    throw new InvitationError("Este convite foi enviado para outro e-mail.", "EMAIL_MISMATCH");
  }
  await db.$transaction(async (tx) => {
    const member = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId: viewer.userId } },
      select: { id: true },
    });
    if (!member) {
      await tx.organizationMember.create({
        data: { organizationId: invitation.organizationId, userId: viewer.userId, role: "CONVIDADO" },
      });
    }
    await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
  });
  return { organizationSlug: invitation.organization.slug };
}

/**
 * Cadastro por convite: a pessoa escolhe nome e senha. Entra como CONVIDADO e
 * fica pendente de confirmação de e-mail (ver auth/verification.ts).
 */
export async function signupViaInvitation(input: { token: string; name: string; password: string }) {
  const { status, invitation } = await findInvitationByToken(input.token);
  if (status !== "valid" || !invitation) throw errorFor(status);
  const existing = await db.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
  if (existing) {
    throw new InvitationError("Já existe uma conta com este e-mail. Entre com ela e abra o convite de novo.", "ACCOUNT_EXISTS");
  }
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await db.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { email: invitation.email, name: input.name, passwordHash },
      select: { id: true, email: true, name: true },
    });
    await tx.organizationMember.create({
      data: { organizationId: invitation.organizationId, userId: created.id, role: "CONVIDADO" },
    });
    await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
    return created;
  });
  return { user, organizationSlug: invitation.organization.slug };
}
