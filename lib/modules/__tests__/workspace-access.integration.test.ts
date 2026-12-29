import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { listWorkflows, insertWorkflow } from "@/lib/modules/workflow/service";

/** Acesso por workspace: quem não foi adicionado não vê nada; ADMIN e OWNER veem todos. */
describe("Acesso por workspace (integração)", () => {
  const suffix = Date.now();
  const ownerEmail = `wsacc-owner-${suffix}@test.local`;
  const memberEmail = `wsacc-membro-${suffix}@test.local`;
  const adminEmail = `wsacc-admin-${suffix}@test.local`;
  let orgId: string;
  let ownerId: string;
  let memberId: string;
  let adminId: string;
  let ws1: string;
  let ws2: string;
  let wf1: string;
  let wf2: string;

  const member = () => ({ userId: memberId, role: "MEMBRO" as const });
  const admin = () => ({ userId: adminId, role: "ADMIN" as const });

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `WS acesso ${suffix}`, name: "Dona", email: ownerEmail, password: "senhaSegura123" });
    orgId = org.organization.id;
    ownerId = org.user.id;

    const m = await db.user.create({ data: { email: memberEmail, name: "Membro", passwordHash: "x" } });
    memberId = m.id;
    await db.organizationMember.create({ data: { organizationId: orgId, userId: memberId, role: "MEMBRO" } });
    const a = await db.user.create({ data: { email: adminEmail, name: "Admin", passwordHash: "x" } });
    adminId = a.id;
    await db.organizationMember.create({ data: { organizationId: orgId, userId: adminId, role: "ADMIN" } });

    // A pessoa MEMBRO precisa de um grupo para ver workflows (regra de área, já existente).
    const area = await db.area.create({ data: { organizationId: orgId, name: "Área geral" } });
    const group = await db.group.create({ data: { organizationId: orgId, areaId: area.id, name: "Grupo geral" } });
    await db.groupMember.create({ data: { organizationId: orgId, groupId: group.id, userId: memberId } });

    const w1 = await db.workspace.create({ data: { organizationId: orgId, name: "Workspace 1" } });
    const w2 = await db.workspace.create({ data: { organizationId: orgId, name: "Workspace 2" } });
    ws1 = w1.id;
    ws2 = w2.id;
    const s1 = await db.space.create({ data: { organizationId: orgId, workspaceId: ws1, name: "Espaço 1" } });
    const s2 = await db.space.create({ data: { organizationId: orgId, workspaceId: ws2, name: "Espaço 2" } });
    const f1 = await db.folder.create({ data: { organizationId: orgId, spaceId: s1.id, name: "F1" } });
    const f2 = await db.folder.create({ data: { organizationId: orgId, spaceId: s2.id, name: "F2" } });
    const flow = { allowBackward: false, allowSkipStages: false, allowReopen: false, identifierUnique: false };
    wf1 = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: f1.id, name: "Fluxo 1", ...flow }))).id;
    wf2 = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: f2.id, name: "Fluxo 2", ...flow }))).id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: [ownerEmail, memberEmail, adminEmail] } } });
  });

  it("pessoa recém-cadastrada não vê nenhum workspace, espaço nem workflow", async () => {
    expect(await workspace.listWorkspaces(orgId, member())).toEqual([]);
    expect(await workspace.listSpaces(orgId, ws1, member())).toEqual([]);
    expect(await listWorkflows(orgId, member())).toEqual([]);
    await expect(workspace.getWorkspace(orgId, ws1, member())).rejects.toThrow(workspace.WorkspaceError);
    await expect(workspace.getSpaceWithFolders(orgId, (await db.space.findFirstOrThrow({ where: { workspaceId: ws1 } })).id, member())).rejects.toThrow(
      workspace.WorkspaceError,
    );
  });

  it("ao ser adicionada a um workspace, a pessoa vê só ele, e só os workflows dele", async () => {
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: ws1, userId: memberId, role: "MEMBRO" } });
    const visible = await workspace.listWorkspaces(orgId, member());
    expect(visible.map((w) => w.id)).toEqual([ws1]);
    expect((await workspace.listSpaces(orgId, ws1, member())).length).toBe(1);
    expect((await workspace.listSpaces(orgId, ws2, member()))).toEqual([]);
    expect((await listWorkflows(orgId, member())).map((w) => w.id)).toEqual([wf1]);
    expect(await workspace.getWorkspace(orgId, ws1, member())).toMatchObject({ id: ws1 });
    await expect(workspace.getWorkspace(orgId, ws2, member())).rejects.toThrow(workspace.WorkspaceError);
  });

  it("ADMIN vê todos os workspaces mesmo sem ser adicionado a nenhum", async () => {
    const all = await workspace.listWorkspaces(orgId, admin());
    expect(all.map((w) => w.id).sort()).toEqual([ws1, ws2].sort());
    expect((await listWorkflows(orgId, admin())).map((w) => w.id).sort()).toEqual([wf1, wf2].sort());
  });

  it("removendo o vínculo, o workspace some de novo", async () => {
    await db.workspaceMember.deleteMany({ where: { workspaceId: ws1, userId: memberId } });
    expect(await workspace.listWorkspaces(orgId, member())).toEqual([]);
    expect(await listWorkflows(orgId, member())).toEqual([]);
  });
});
