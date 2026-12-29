import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PermissionError } from "@/lib/modules/permissions";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { getWorkloadSummary } from "@/lib/modules/task/service";
import { createTask } from "@/lib/modules/task/service";
import { insertWorkflow } from "@/lib/modules/workflow/service";
import {
  assertTargetAction,
  canViewTarget,
  effectiveWorkspaceRole,
} from "@/lib/modules/workspace/access";

/**
 * As duas lacunas de acesso fechadas:
 * 1. O papel efetivo no workspace limita as ações (o menor entre o da organização e o do workspace).
 * 2. Quem não vê o workspace não escreve nele nem lê os itens dele.
 */
describe("Papel no workspace e escrita restrita (integração)", () => {
  const suffix = Date.now();
  const emails = {
    owner: `guard-owner-${suffix}@test.local`,
    gestorConvidadoWs: `guard-gestor-${suffix}@test.local`,
    membroLiderWs: `guard-membro-${suffix}@test.local`,
    semVinculo: `guard-fora-${suffix}@test.local`,
  };
  let orgId: string;
  let ids: Record<keyof typeof emails, string>;
  let wsA: string;
  let wsB: string;
  let wfA: string;
  let wfB: string;
  let taskB: string;

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `Guard ${suffix}`, name: "Dona", email: emails.owner, password: "senhaSegura123" });
    orgId = org.organization.id;
    ids = { owner: org.user.id } as Record<keyof typeof emails, string>;
    const people: Array<[keyof typeof emails, "GESTOR" | "MEMBRO"]> = [
      ["gestorConvidadoWs", "GESTOR"],
      ["membroLiderWs", "MEMBRO"],
      ["semVinculo", "MEMBRO"],
    ];
    for (const [key, role] of people) {
      const u = await db.user.create({ data: { email: emails[key], name: key, passwordHash: "x" } });
      ids[key] = u.id;
      await db.organizationMember.create({ data: { organizationId: orgId, userId: u.id, role } });
    }

    const ws = await db.workspace.create({ data: { organizationId: orgId, name: "A" } });
    const wsb = await db.workspace.create({ data: { organizationId: orgId, name: "B" } });
    wsA = ws.id;
    wsB = wsb.id;
    // Em A: o gestor da organização entra só como convidado; o membro entra como líder.
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: wsA, userId: ids.gestorConvidadoWs, role: "CONVIDADO" } });
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: wsA, userId: ids.membroLiderWs, role: "LIDER" } });
    // Em B: ninguém além do dono (que vê tudo).

    const flow = { allowBackward: false, allowSkipStages: false, allowReopen: false, identifierUnique: false };
    const sA = await db.space.create({ data: { organizationId: orgId, workspaceId: wsA, name: "Espaço A" } });
    const sB = await db.space.create({ data: { organizationId: orgId, workspaceId: wsB, name: "Espaço B" } });
    const fA = await db.folder.create({ data: { organizationId: orgId, spaceId: sA.id, name: "FA" } });
    const fB = await db.folder.create({ data: { organizationId: orgId, spaceId: sB.id, name: "FB" } });
    wfA = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: fA.id, name: "Fluxo A", ...flow }))).id;
    wfB = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: fB.id, name: "Fluxo B", ...flow }))).id;
    taskB = (await createTask(orgId, { workflowId: wfB, title: "Tarefa do B", assigneeId: ids.owner })).id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
  });

  it("papel efetivo é o menor entre o da organização e o do workspace", async () => {
    // GESTOR na organização, mas CONVIDADO no workspace A → CONVIDADO.
    expect(await effectiveWorkspaceRole(orgId, { userId: ids.gestorConvidadoWs, role: "GESTOR" }, wsA)).toBe("CONVIDADO");
    // MEMBRO na organização, LIDER no workspace A → MEMBRO.
    expect(await effectiveWorkspaceRole(orgId, { userId: ids.membroLiderWs, role: "MEMBRO" }, wsA)).toBe("MEMBRO");
    // Dono vê todos: papel da organização.
    expect(await effectiveWorkspaceRole(orgId, { userId: ids.owner, role: "OWNER" }, wsB)).toBe("OWNER");
    // Sem vínculo com o workspace: sem papel.
    expect(await effectiveWorkspaceRole(orgId, { userId: ids.semVinculo, role: "MEMBRO" }, wsA)).toBeNull();
  });

  it("CONVIDADO no workspace não cria tarefa, mesmo sendo GESTOR na organização", async () => {
    await expect(
      assertTargetAction(orgId, { userId: ids.gestorConvidadoWs, role: "GESTOR" }, { workflowId: wfA }, "task:create"),
    ).rejects.toThrow(PermissionError);
  });

  it("MEMBRO no workspace (mesmo LIDER lá) não exclui tarefa, porque o papel efetivo é MEMBRO", async () => {
    await expect(
      assertTargetAction(orgId, { userId: ids.membroLiderWs, role: "MEMBRO" }, { workflowId: wfA }, "task:delete"),
    ).rejects.toThrow(PermissionError);
    // Mas cria tarefa (MEMBRO basta).
    await assertTargetAction(orgId, { userId: ids.membroLiderWs, role: "MEMBRO" }, { workflowId: wfA }, "task:create");
  });

  it("quem não vê o workspace não escreve nele, mesmo sendo GESTOR da organização", async () => {
    await expect(
      assertTargetAction(orgId, { userId: ids.semVinculo, role: "GESTOR" }, { workflowId: wfA }, "workflow:manage"),
    ).rejects.toThrow(PermissionError);
    await expect(
      assertTargetAction(orgId, { userId: ids.semVinculo, role: "GESTOR" }, { spaceId: (await db.space.findFirstOrThrow({ where: { workspaceId: wsA } })).id }, "space:update"),
    ).rejects.toThrow(PermissionError);
  });

  it("quem não vê o workspace não lê o item, e o dono lê", async () => {
    expect(await canViewTarget(orgId, { userId: ids.semVinculo, role: "MEMBRO" }, { taskId: taskB })).toBe(false);
    expect(await canViewTarget(orgId, { userId: ids.semVinculo, role: "MEMBRO" }, { workflowId: wfB })).toBe(false);
    expect(await canViewTarget(orgId, { userId: ids.owner, role: "OWNER" }, { taskId: taskB })).toBe(true);
  });

  it("carga de trabalho não mostra tarefas de workspaces que a pessoa não vê", async () => {
    const summaryOwner = await getWorkloadSummary(orgId, { userId: ids.owner, role: "OWNER" });
    const ownerTasks = summaryOwner.flatMap((m) => m.tasks.map((t) => t.id));
    expect(ownerTasks).toContain(taskB);

    const summarySemVinculo = await getWorkloadSummary(orgId, { userId: ids.semVinculo, role: "MEMBRO" });
    const hidden = summarySemVinculo.flatMap((m) => m.tasks.map((t) => t.id));
    expect(hidden).not.toContain(taskB);
  });
});
