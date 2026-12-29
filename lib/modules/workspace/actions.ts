"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { requirePermission, type Action, type Role } from "@/lib/modules/permissions";
import * as service from "./service";
import * as members from "./members";
import { assertTargetAction } from "./access";
import { db } from "@/lib/db";
import { WorkspaceError } from "./service";
import {
  createFolderSchema,
  createWorkflowInFolderSchema,
  createSpaceSchema,
  createWorkspaceSchema,
  reorderSchema,
  updateFolderSchema,
  updateWorkflowInSpaceSchema,
  updateSpaceSchema,
  updateWorkspaceSchema,
  setWorkspaceMemberRoleSchema,
  workspaceMemberSchema,
} from "./schemas";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Mesmo molde dos demais módulos: sessão → zod → requirePermission →
 * service (que filtra por organizationId). Reordenar não tem Action
 * própria em permissions/actions.ts — reusa `*:update` como
 * permissão mínima para reordenar aquele nível (ver CONTEXTO.MD).
 */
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
    if (err instanceof WorkspaceError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof Error && err.name === "PermissionError") {
      return { ok: false, error: "Você não tem permissão para esta ação." };
    }
    throw err;
  }
}

function assertCan(role: Role, action: Action) {
  requirePermission(role, action);
}

/** Ação dentro de um workspace: papel efetivo da pessoa no workspace do alvo (ver access.ts). */
function inWorkspace(
  session: { organizationId: string; id: string; role: Role },
  target: Parameters<typeof assertTargetAction>[2],
  action: Action,
) {
  return assertTargetAction(session.organizationId, { userId: session.id, role: session.role }, target, action);
}

// ── Workspace ──────────────────────────────────────────────────────

export async function createWorkspaceAction(formData: unknown) {
  const parsed = createWorkspaceSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async ({ organizationId, role, id }) => {
    assertCan(role, "workspace:create");
    const created = await service.createWorkspace(organizationId, parsed.data);
    // Quem cria o workspace fica nele como gestor; sem isso não conseguiria vê-lo depois.
    await db.workspaceMember.create({
      data: { organizationId, workspaceId: created.id, userId: id, role: "GESTOR" },
    });
    return created;
  });
}

export async function updateWorkspaceAction(formData: unknown) {
  const parsed = updateWorkspaceSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { workspaceId: parsed.data.id }, "workspace:update");
    const { organizationId } = session;
    return service.updateWorkspace(organizationId, parsed.data.id, parsed.data);
  });
}

export async function deleteWorkspaceAction(id: string) {
  return withSession(async (session) => {
    await inWorkspace(session, { workspaceId: id }, "workspace:delete");
    const { organizationId } = session;
    return service.deleteWorkspace(organizationId, id);
  });
}

// ── Space ──────────────────────────────────────────────────────────

export async function createSpaceAction(formData: unknown) {
  const parsed = createSpaceSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { workspaceId: parsed.data.workspaceId }, "space:create");
    const { organizationId } = session;
    return service.createSpace(organizationId, parsed.data);
  });
}

export async function updateSpaceAction(formData: unknown) {
  const parsed = updateSpaceSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { spaceId: parsed.data.id }, "space:update");
    const { organizationId } = session;
    return service.updateSpace(organizationId, parsed.data.id, parsed.data);
  });
}

export async function deleteSpaceAction(id: string) {
  return withSession(async (session) => {
    await inWorkspace(session, { spaceId: id }, "space:delete");
    const { organizationId } = session;
    return service.deleteSpace(organizationId, id);
  });
}

export async function reorderSpacesAction(formData: unknown) {
  const parsed = reorderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { workspaceId: parsed.data.parentId }, "space:update");
    const { organizationId } = session;
    return service.reorderSpaces(organizationId, parsed.data.parentId, parsed.data.orderedIds);
  });
}

// ── Folder ─────────────────────────────────────────────────────────

export async function createFolderAction(formData: unknown) {
  const parsed = createFolderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { spaceId: parsed.data.spaceId }, "folder:create");
    const { organizationId } = session;
    return service.createFolder(organizationId, parsed.data);
  });
}

export async function updateFolderAction(formData: unknown) {
  const parsed = updateFolderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { folderId: parsed.data.id }, "folder:update");
    const { organizationId } = session;
    return service.updateFolder(organizationId, parsed.data.id, parsed.data);
  });
}

export async function deleteFolderAction(id: string) {
  return withSession(async (session) => {
    await inWorkspace(session, { folderId: id }, "folder:delete");
    const { organizationId } = session;
    return service.deleteFolder(organizationId, id);
  });
}

export async function reorderFoldersAction(formData: unknown) {
  const parsed = reorderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { spaceId: parsed.data.parentId }, "folder:update");
    const { organizationId } = session;
    return service.reorderFolders(organizationId, parsed.data.parentId, parsed.data.orderedIds);
  });
}

// ── List ───────────────────────────────────────────────────────────

export async function createWorkflowInFolderAction(formData: unknown) {
  const parsed = createWorkflowInFolderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { folderId: parsed.data.folderId }, "list:create");
    const { organizationId } = session;
    return service.createWorkflowInFolder(organizationId, parsed.data);
  });
}

export async function updateWorkflowInSpaceAction(formData: unknown) {
  const parsed = updateWorkflowInSpaceSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { workflowId: parsed.data.id }, "list:update");
    const { organizationId } = session;
    return service.updateWorkflowInSpace(organizationId, parsed.data.id, parsed.data);
  });
}

export async function deleteWorkflowInSpaceAction(id: string) {
  return withSession(async (session) => {
    await inWorkspace(session, { workflowId: id }, "list:delete");
    const { organizationId } = session;
    return service.deleteWorkflowInSpace(organizationId, id);
  });
}

/**
 * Leitura — não passa por `requirePermission` (mesma convenção do
 * restante do módulo: qualquer membro autenticado pode ver a lista
 * de Lists para escolher onde lançar uma Task). Usada pelas
 * ferramentas de Melhoria Contínua (client components), que não
 * podem chamar `service.ts` direto.
 */
export async function listWorkflowsForPickerAction() {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return { ok: false as const, error: "Sessão expirada. Faça login novamente." };
  }
  const data = await service.listWorkflowsForPicker(session.user.organizationId);
  return { ok: true as const, data };
}

/** Mesma convenção de `listWorkflowsForPickerAction` — usada pela aprovação final de Business Case (Fase 5). */
export async function listFoldersForPickerAction() {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return { ok: false as const, error: "Sessão expirada. Faça login novamente." };
  }
  const data = await service.listFoldersForPicker(session.user.organizationId);
  return { ok: true as const, data };
}

export async function reorderWorkflowsAction(formData: unknown) {
  const parsed = reorderSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(async (session) => {
    await inWorkspace(session, { folderId: parsed.data.parentId }, "list:update");
    const { organizationId } = session;
    return service.reorderWorkflows(organizationId, parsed.data.parentId, parsed.data.orderedIds);
  });
}

// ── Pessoas de um workspace ───────────────────────────────────────

export async function addWorkspaceMemberAction(formData: unknown) {
  const parsed = workspaceMemberSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(({ organizationId, id, role }) =>
    members.addWorkspaceMember(organizationId, { userId: id, role }, parsed.data.workspaceId, parsed.data.userId),
  );
}

export async function removeWorkspaceMemberAction(formData: unknown) {
  const parsed = workspaceMemberSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(({ organizationId, id, role }) =>
    members.removeWorkspaceMember(organizationId, { userId: id, role }, parsed.data.workspaceId, parsed.data.userId),
  );
}

export async function setWorkspaceMemberRoleAction(formData: unknown) {
  const parsed = setWorkspaceMemberRoleSchema.safeParse(formData);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  return withSession(({ organizationId, id, role }) =>
    members.setWorkspaceMemberRole(
      organizationId,
      { userId: id, role },
      parsed.data.workspaceId,
      parsed.data.userId,
      parsed.data.role,
    ),
  );
}
