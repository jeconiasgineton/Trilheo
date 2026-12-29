import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { getNavTree } from "@/lib/modules/workspace/nav";
import { insertWorkflow } from "@/lib/modules/workflow/service";

/** Árvore lateral: espaços na ordem, workflows visíveis na ordem, espaço vazio incluído. */
describe("Árvore de navegação lateral (integração)", () => {
  const suffix = Date.now();
  const email = `nav-${suffix}@test.local`;
  const memberEmail = `nav-membro-${suffix}@test.local`;
  let orgId: string;
  let ownerId: string;
  let memberId: string;

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `Nav ${suffix}`, name: "Dona", email, password: "senhaSegura123" });
    orgId = org.organization.id;
    ownerId = org.user.id;

    const ws = await db.workspace.create({ data: { organizationId: orgId, name: "Escritório" } });
    const sA = await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "B espaço", order: 1 } });
    const sB = await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "A espaço", order: 0 } });
    await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "Vazio", order: 2 } });
    const fA = await db.folder.create({ data: { organizationId: orgId, spaceId: sA.id, name: "F" } });

    const flow = { allowBackward: false, allowSkipStages: false, allowReopen: false, identifierUnique: false };
    const wf = (folderId: string, name: string) =>
      db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId, name, ...flow }));
    await wf(fA.id, "Segundo");
    await wf(fA.id, "Primeiro");
    await db.workflow.updateMany({ where: { organizationId: orgId, name: "Primeiro" }, data: { order: 0 } });
    await db.workflow.updateMany({ where: { organizationId: orgId, name: "Segundo" }, data: { order: 1 } });
    const restricted = await wf(fA.id, "Restrito");
    await db.workflow.update({ where: { id: restricted.id }, data: { order: 2 } });
    const area = await db.area.create({ data: { organizationId: orgId, name: "Área restrita" } });
    await db.workflow.update({ where: { id: restricted.id }, data: { areaId: area.id } });

    const fB = await db.folder.create({ data: { organizationId: orgId, spaceId: sB.id, name: "F B" } });
    await wf(fB.id, "Único");

    const member = await db.user.create({ data: { email: memberEmail, name: "Membro", passwordHash: "x" } });
    memberId = member.id;
    await db.organizationMember.create({ data: { organizationId: orgId, userId: memberId, role: "MEMBRO" } });
    const otherArea = await db.area.create({ data: { organizationId: orgId, name: "Outra área" } });
    const group = await db.group.create({ data: { organizationId: orgId, areaId: otherArea.id, name: "Grupo" } });
    await db.groupMember.create({ data: { organizationId: orgId, groupId: group.id, userId: memberId } });
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: ws.id, userId: memberId, role: "MEMBRO" } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: [email, memberEmail] } } });
  });

  it("espaços na ordem e workflows na ordem, incluindo espaço vazio", async () => {
    const [ws] = await getNavTree(orgId, { userId: ownerId, role: "OWNER" });
    expect(ws.spaces.map((s) => s.name)).toEqual(["A espaço", "B espaço", "Vazio"]);
    const b = ws.spaces.find((s) => s.name === "B espaço")!;
    expect(b.workflows.map((w) => w.name)).toEqual(["Primeiro", "Segundo", "Restrito"]);
    expect(ws.spaces.find((s) => s.name === "Vazio")!.workflows).toEqual([]);
  });

  it("quem não está no grupo não vê o workflow restrito", async () => {
    const [ws] = await getNavTree(orgId, { userId: memberId, role: "MEMBRO" });
    const b = ws.spaces.find((s) => s.name === "B espaço")!;
    expect(b.workflows.map((w) => w.name)).toEqual(["Primeiro", "Segundo"]);
  });
});
