"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { requirePermission, type Role } from "@/lib/modules/permissions";
import * as service from "./service";
import { AccessError } from "./service";
import {
  createAreaSchema,
  createGroupSchema,
  groupMemberSchema,
  updateAreaSchema,
  updateGroupSchema,
} from "./schemas";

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
    if (err instanceof AccessError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

function invalid(error: { issues: { message: string }[] }): ActionResult<never> {
  return { ok: false, error: error.issues[0]?.message ?? "Dados inválidos." };
}

export async function createAreaAction(formData: unknown) {
  const parsed = createAreaSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "area:manage");
    return service.createArea(organizationId, parsed.data);
  });
}

export async function updateAreaAction(formData: unknown) {
  const parsed = updateAreaSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "area:manage");
    return service.updateArea(organizationId, parsed.data);
  });
}

export async function deleteAreaAction(id: string) {
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "area:manage");
    return service.deleteArea(organizationId, id);
  });
}

export async function createGroupAction(formData: unknown) {
  const parsed = createGroupSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "group:manage");
    return service.createGroup(organizationId, parsed.data);
  });
}

export async function updateGroupAction(formData: unknown) {
  const parsed = updateGroupSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "group:manage");
    return service.updateGroup(organizationId, parsed.data);
  });
}

export async function deleteGroupAction(id: string) {
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "group:manage");
    return service.deleteGroup(organizationId, id);
  });
}

export async function addGroupMemberAction(formData: unknown) {
  const parsed = groupMemberSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "group:manage");
    return service.addGroupMember(organizationId, parsed.data.groupId, parsed.data.userId);
  });
}

export async function removeGroupMemberAction(formData: unknown) {
  const parsed = groupMemberSchema.safeParse(formData);
  if (!parsed.success) return invalid(parsed.error);
  return withSession(({ organizationId, role }) => {
    requirePermission(role, "group:manage");
    return service.removeGroupMember(organizationId, parsed.data.groupId, parsed.data.userId);
  });
}
