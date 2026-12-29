import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import type { Role } from "@/lib/modules/permissions";
import { removeUserFromGroups } from "@/lib/modules/access/service";
import type { SignupInput } from "./schemas";

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code: "EMAIL_IN_USE" | "NOT_FOUND" | "ALREADY_MEMBER" | "LAST_OWNER",
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function notFound(entity: string): never {
  throw new AuthError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

/** Slug amigável para URL (/[orgSlug]/...), com sufixo numérico em caso de colisão. */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export async function uniqueOrganizationSlug(base: string): Promise<string> {
  const root = slugify(base) || "org";
  let candidate = root;
  let suffix = 2;
  while (await db.organization.findUnique({ where: { slug: candidate }, select: { id: true } })) {
    candidate = `${root}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Signup: cria Organization + User + OrganizationMember(OWNER) numa
 * transação. Primeiro usuário da organização é sempre OWNER (regra
 * do prompt original da Fase 1).
 */
export async function createOrganizationWithOwner(input: SignupInput) {
  const email = input.email.trim().toLowerCase();
  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    throw new AuthError("Este email já está em uso.", "EMAIL_IN_USE");
  }

  const slug = await uniqueOrganizationSlug(input.organizationName);
  const passwordHash = await bcrypt.hash(input.password, 12);

  return db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: { name: input.organizationName, slug },
    });
    const user = await tx.user.create({
      data: { email, name: input.name, passwordHash },
    });
    await tx.organizationMember.create({
      data: { organizationId: organization.id, userId: user.id, role: "OWNER" },
    });
    return { organization, user };
  });
}

/**
 * Usado pelo NextAuth `authorize()` — função de serviço separada
 * (em vez de lógica inline no provider) para ser testável sem subir
 * o Next. Devolve o User se as credenciais forem válidas, senão null
 * (NextAuth trata null como "credenciais inválidas").
 */
export async function verifyCredentials(email: string, password: string) {
  const normalized = email.trim().toLowerCase();
  const user = await db.user.findUnique({ where: { email: normalized } });
  if (!user) return null;
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return null;
  return user;
}

/** Membros da organização, para UI de gestão de membros e select de responsável em Task. */
export function listOrganizationMembers(organizationId: string) {
  return db.organizationMember.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
}

async function getMemberInOrg(organizationId: string, memberId: string) {
  const member = await db.organizationMember.findFirst({
    where: { id: memberId, organizationId },
  });
  if (!member) notFound("Membro");
  return member;
}

/**
 * Troca de papel de um membro. A regra de QUEM pode alterar PARA
 * QUAL papel (canChangeRole) é checada no action, que tem acesso ao
 * papel de quem está agindo — este service só garante que o alvo
 * pertence à organização e impede rebaixar o último OWNER (a
 * organização sempre precisa de pelo menos um).
 */
export async function changeMemberRole(
  organizationId: string,
  memberId: string,
  newRole: Role,
) {
  const member = await getMemberInOrg(organizationId, memberId);
  if (member.role === "OWNER" && newRole !== "OWNER") {
    const ownerCount = await db.organizationMember.count({
      where: { organizationId, role: "OWNER" },
    });
    if (ownerCount <= 1) {
      throw new AuthError(
        "A organização precisa de pelo menos um OWNER.",
        "LAST_OWNER",
      );
    }
  }
  return db.organizationMember.update({
    where: { id: memberId },
    data: { role: newRole },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
}

/** Remove um membro da organização (não exclui o User, só o vínculo). */
export async function removeMember(organizationId: string, memberId: string) {
  const member = await getMemberInOrg(organizationId, memberId);
  if (member.role === "OWNER") {
    const ownerCount = await db.organizationMember.count({
      where: { organizationId, role: "OWNER" },
    });
    if (ownerCount <= 1) {
      throw new AuthError(
        "A organização precisa de pelo menos um OWNER — transfira a titularidade antes de remover.",
        "LAST_OWNER",
      );
    }
  }
  await db.organizationMember.delete({ where: { id: memberId } });
  await removeUserFromGroups(organizationId, member.userId);
}
