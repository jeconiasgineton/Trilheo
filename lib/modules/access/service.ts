import { db } from "@/lib/db";
import type { CreateAreaInput, CreateGroupInput, UpdateAreaInput, UpdateGroupInput } from "./schemas";

export class AccessError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "CYCLE" | "IN_USE" | "INVALID_MEMBER",
  ) {
    super(message);
    this.name = "AccessError";
  }
}

function notFound(entity: string): never {
  throw new AccessError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

export async function assertAreaInOrg(organizationId: string, id: string) {
  const area = await db.area.findFirst({ where: { id, organizationId }, select: { id: true } });
  if (!area) notFound("Área");
}

async function assertGroupInOrg(organizationId: string, id: string) {
  const group = await db.group.findFirst({ where: { id, organizationId }, select: { id: true } });
  if (!group) notFound("Grupo");
}

export function listAreas(organizationId: string) {
  return db.area.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      parentId: true,
      _count: { select: { children: true, groups: true, templates: true } },
    },
  });
}

export async function createArea(organizationId: string, input: CreateAreaInput) {
  if (input.parentId) await assertAreaInOrg(organizationId, input.parentId);
  return db.area.create({
    data: { organizationId, name: input.name, parentId: input.parentId ?? null },
  });
}

/** Impede que uma área vire ancestral de si mesma (ex.: Matriz → Filial → Matriz). */
async function assertNoCycle(areaId: string, newParentId: string) {
  let cursor: string | null = newParentId;
  while (cursor) {
    if (cursor === areaId) {
      throw new AccessError("Uma área não pode ser subárea de si mesma ou de uma das suas subáreas.", "CYCLE");
    }
    const parent: { parentId: string | null } | null = await db.area.findUnique({
      where: { id: cursor },
      select: { parentId: true },
    });
    cursor = parent?.parentId ?? null;
  }
}

export async function updateArea(organizationId: string, input: UpdateAreaInput) {
  await assertAreaInOrg(organizationId, input.id);
  if (input.parentId) {
    await assertAreaInOrg(organizationId, input.parentId);
    await assertNoCycle(input.id, input.parentId);
  }
  return db.area.update({
    where: { id: input.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
    },
  });
}

export async function deleteArea(organizationId: string, id: string) {
  await assertAreaInOrg(organizationId, id);
  const usage = await db.area.findUnique({
    where: { id },
    select: { _count: { select: { children: true, groups: true, templates: true } } },
  });
  const total = (usage?._count.children ?? 0) + (usage?._count.groups ?? 0) + (usage?._count.templates ?? 0);
  if (total > 0) {
    throw new AccessError("Esta área tem subáreas, grupos ou formulários. Mova-os antes de excluir.", "IN_USE");
  }
  await db.area.delete({ where: { id } });
}

export function listGroups(organizationId: string) {
  return db.group.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      areaId: true,
      area: { select: { id: true, name: true } },
      members: { select: { userId: true } },
    },
  });
}

export async function createGroup(organizationId: string, input: CreateGroupInput) {
  await assertAreaInOrg(organizationId, input.areaId);
  return db.group.create({ data: { organizationId, name: input.name, areaId: input.areaId } });
}

export async function updateGroup(organizationId: string, input: UpdateGroupInput) {
  await assertGroupInOrg(organizationId, input.id);
  if (input.areaId) await assertAreaInOrg(organizationId, input.areaId);
  return db.group.update({
    where: { id: input.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.areaId !== undefined ? { areaId: input.areaId } : {}),
    },
  });
}

export async function deleteGroup(organizationId: string, id: string) {
  await assertGroupInOrg(organizationId, id);
  // Regra de aviso que aponta para o grupo: sem ele, a regra falharia a cada disparo.
  // Bloqueia a exclusão até que o gestor troque ou apague essas regras.
  const notifying = await db.workflowAutomation.findMany({
    where: { organizationId, actionType: "NOTIFY", actionConfig: { path: ["groupId"], equals: id } },
    select: { name: true },
  });
  if (notifying.length > 0) {
    const names = notifying.map((a) => `"${a.name}"`).join(", ");
    throw new AccessError(
      `Este grupo é avisado pelas automações ${names}. Troque o grupo dessas regras ou apague-as antes de excluir o grupo.`,
      "IN_USE",
    );
  }
  await db.group.delete({ where: { id } });
}

export async function addGroupMember(organizationId: string, groupId: string, userId: string) {
  await assertGroupInOrg(organizationId, groupId);
  const isMember = await db.organizationMember.findFirst({
    where: { organizationId, userId },
    select: { id: true },
  });
  if (!isMember) {
    throw new AccessError("Este usuário não é membro desta organização.", "INVALID_MEMBER");
  }
  await db.groupMember.upsert({
    where: { groupId_userId: { groupId, userId } },
    create: { organizationId, groupId, userId },
    update: {},
  });
}

export async function removeGroupMember(organizationId: string, groupId: string, userId: string) {
  await assertGroupInOrg(organizationId, groupId);
  await db.groupMember.deleteMany({ where: { organizationId, groupId, userId } });
}

export async function resolveGroups(organizationId: string, groupIds: string[]) {
  const groups = await db.group.findMany({
    where: { organizationId, id: { in: groupIds } },
    select: { id: true, areaId: true },
  });
  if (groups.length !== new Set(groupIds).size) notFound("Grupo");
  return groups;
}

/** Grupos de um usuário nesta organização, com a área de cada um — base da regra de visibilidade dos formulários. */
export async function getViewerGroups(organizationId: string, userId: string) {
  const rows = await db.groupMember.findMany({
    where: { organizationId, userId },
    select: { group: { select: { id: true, areaId: true } } },
  });
  return rows.map((r) => r.group);
}

/** Usado quando alguém sai da organização: sem isso, a participação em grupos voltaria se a pessoa retornasse. */
export async function removeUserFromGroups(organizationId: string, userId: string) {
  await db.groupMember.deleteMany({ where: { organizationId, userId } });
}
