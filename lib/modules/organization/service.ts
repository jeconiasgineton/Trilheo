import { z } from "zod";
import { db } from "@/lib/db";
import { uniqueOrganizationSlug } from "@/lib/modules/auth/service";
import { removeUserFromGroups } from "@/lib/modules/access/service";
import { requirePermission, type Role } from "@/lib/modules/permissions";

export class OrganizationError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "LAST_OWNER",
  ) {
    super(message);
    this.name = "OrganizationError";
  }
}

export const organizationNameSchema = z
  .string()
  .trim()
  .min(2, "O nome da organização precisa ter pelo menos 2 caracteres.")
  .max(120, "O nome da organização pode ter no máximo 120 caracteres.");

/** Organizações em que a pessoa tem vínculo, com o papel dela em cada uma. */
export async function listMyOrganizations(userId: string) {
  const rows = await db.organizationMember.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { role: true, organization: { select: { id: true, name: true, slug: true } } },
  });
  return rows.map((r) => ({ id: r.organization.id, name: r.organization.name, slug: r.organization.slug, role: r.role }));
}

/** Cria uma organização nova; quem cria entra como OWNER. */
export async function createOrganizationForUser(userId: string, name: string) {
  const parsed = organizationNameSchema.parse(name);
  const slug = await uniqueOrganizationSlug(parsed);
  return db.$transaction(async (tx) => {
    const organization = await tx.organization.create({ data: { name: parsed, slug } });
    await tx.organizationMember.create({ data: { organizationId: organization.id, userId, role: "OWNER" } });
    return organization;
  });
}

/** Renomear a organização: ADMIN e OWNER (`organization:update`). */
export async function renameOrganization(organizationId: string, viewer: { role: Role }, name: string) {
  requirePermission(viewer.role, "organization:update");
  const parsed = organizationNameSchema.parse(name);
  const { count } = await db.organization.updateMany({ where: { id: organizationId }, data: { name: parsed } });
  if (count === 0) throw new OrganizationError("Organização não encontrada.", "NOT_FOUND");
  return db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { id: true, name: true, slug: true } });
}

/**
 * Sair da organização. Tira também os vínculos da pessoa lá dentro (grupos e
 * workspaces). Não deixa a organização sem nenhum OWNER.
 */
export async function leaveOrganization(organizationId: string, userId: string) {
  const member = await db.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true },
  });
  if (!member) throw new OrganizationError("Você não faz parte desta organização.", "NOT_FOUND");
  if (member.role === "OWNER") {
    const owners = await db.organizationMember.count({ where: { organizationId, role: "OWNER" } });
    if (owners <= 1) {
      throw new OrganizationError("Você é o único OWNER. Passe a propriedade para outra pessoa antes de sair.", "LAST_OWNER");
    }
  }
  await db.$transaction(async (tx) => {
    await tx.workspaceMember.deleteMany({ where: { organizationId, userId } });
    await tx.organizationMember.delete({ where: { organizationId_userId: { organizationId, userId } } });
  });
  await removeUserFromGroups(organizationId, userId);
}
