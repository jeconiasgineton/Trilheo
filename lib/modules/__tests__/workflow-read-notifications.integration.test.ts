import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as access from "@/lib/modules/access/service";
import * as wf from "@/lib/modules/workflow/service";
import { withWorkspaceAccess } from "./helpers/workspace-access";

// Workflows criados aqui ficam no workspace com acesso dos membros da organização.
const wfAccess = { createWorkflow: withWorkspaceAccess(wf.createWorkflow) };
import type { Role } from "@/lib/modules/permissions";

/** Workflow sem as fases padrão: cada teste monta as próprias etapas. */
async function createEmptyWorkflow(...args: Parameters<typeof wf.createWorkflow>) {
  const created = await wfAccess.createWorkflow(...args);
  await db.pipelinePhase.deleteMany({ where: { pipelineId: created.id } });
  return created;
}

/** Avisos lidos são por pessoa: marcar para um não muda o estado para os outros. */
describe("Workflows: avisos lidos por pessoa", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  const userIds: string[] = [];
  let gestor: wf.Viewer;
  let membroG: wf.Viewer;
  let membroH: wf.Viewer;
  let workflowId: string;

  async function makeMember(orgId: string, email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Lidos ${suffix}`,
      name: "Owner",
      email: `lidos-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;
    gestor = { userId: org.user.id, role: "OWNER" };
    const gId = await makeMember(orgId, `lidos-g-${suffix}@test.local`, "MEMBRO");
    const hId = await makeMember(orgId, `lidos-h-${suffix}@test.local`, "MEMBRO");
    membroG = { userId: gId, role: "MEMBRO" };
    membroH = { userId: hId, role: "MEMBRO" };

    const area = await access.createArea(orgId, { name: `Área ${suffix}` });
    const groupG = await access.createGroup(orgId, { name: `G ${suffix}`, areaId: area.id });
    const groupH = await access.createGroup(orgId, { name: `H ${suffix}`, areaId: area.id });
    await access.addGroupMember(orgId, groupG.id, gId);
    await access.addGroupMember(orgId, groupH.id, hId);

    workflowId = (
      await createEmptyWorkflow(orgId, gestor, {
        name: `Lidos ${suffix}`,
        identifierUnique: false,
        allowBackward: false,
        allowSkipStages: false,
        allowReopen: false,
      })
    ).id;
    const s1 = await wf.createStage(orgId, gestor, { workflowId, name: "S1" });
    await wf.createAutomation(orgId, gestor, {
      workflowId,
      name: "Avisar G",
      enabled: true,
      trigger: { triggerType: "STAGE_ENTERED", stageId: s1.id },
      action: { actionType: "NOTIFY", groupId: groupG.id },
    });
    // Começa um caso: a entrada na S1 gera o aviso para o grupo G.
    const tpl = await db.formTemplate.create({ data: { organizationId: orgId, title: `T ${suffix}`, createdById: org.user.id } });
    await wf.setStageForms(orgId, gestor, { stageId: s1.id, forms: [{ templateId: tpl.id, required: false }] });
    await wf.startCase(orgId, gestor, { workflowId, templateId: tpl.id, answers: {} });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: org.organization.id } });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id] } } });
  });

  it("aviso aparece como não lido só para quem está no grupo, e marcar não afeta os outros", async () => {
    const orgId = org.organization.id;
    const boardG = await wf.getBoard(orgId, membroG, workflowId);
    expect(boardG.unreadCount).toBe(1);
    expect(boardG.notifications[0].read).toBe(false);

    const marked = await wf.markNotificationsRead(orgId, membroG, workflowId);
    expect(marked.count).toBe(1);
    const afterG = await wf.getBoard(orgId, membroG, workflowId);
    expect(afterG.unreadCount).toBe(0);
    expect(afterG.notifications[0].read).toBe(true);

    // Marcar de novo não cria nada e não quebra.
    expect((await wf.markNotificationsRead(orgId, membroG, workflowId)).count).toBe(0);

    // Gestor continua com o aviso não lido: o estado é por pessoa.
    expect((await wf.getBoard(orgId, gestor, workflowId)).unreadCount).toBe(1);

    // Quem está só no grupo H não vê o aviso nem conta como não lido.
    const boardH = await wf.getBoard(orgId, membroH, workflowId);
    expect(boardH.notifications).toHaveLength(0);
    expect(boardH.unreadCount).toBe(0);
    expect((await wf.markNotificationsRead(orgId, membroH, workflowId)).count).toBe(0);
  });
});
