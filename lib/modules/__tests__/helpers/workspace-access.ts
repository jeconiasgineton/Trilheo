import { db } from "@/lib/db";

/**
 * Dá acesso ao workspace de um workflow a todos os membros da organização
 * (mesmo efeito que a migração teve sobre os dados existentes). Usado pelos
 * testes de workflow, cujo foco não é a visibilidade por workspace.
 */
export async function grantOrgMembersAccessToWorkflow(organizationId: string, workflowId: string) {
  const workflow = await db.workflow.findUniqueOrThrow({
    where: { id: workflowId },
    select: { folder: { select: { space: { select: { workspaceId: true } } } } },
  });
  const members = await db.organizationMember.findMany({
    where: { organizationId },
    select: { userId: true, role: true },
  });
  await db.workspaceMember.createMany({
    data: members.map((m) => ({
      organizationId,
      workspaceId: workflow.folder.space.workspaceId,
      userId: m.userId,
      role: m.role,
    })),
    skipDuplicates: true,
  });
}

/** Envolve `createWorkflow` para já conceder acesso ao workspace criado. */
export function withWorkspaceAccess<A extends unknown[], R extends { id: string }>(
  fn: (...args: A) => Promise<R>,
) {
  return async (...args: A): Promise<R> => {
    const created = await fn(...args);
    await grantOrgMembersAccessToWorkflow(args[0] as string, created.id);
    return created;
  };
}
