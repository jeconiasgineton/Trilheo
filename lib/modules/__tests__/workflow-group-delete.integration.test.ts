import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as access from "@/lib/modules/access/service";
import * as wf from "@/lib/modules/workflow/service";

/** Workflow sem as fases padrão: cada teste monta as próprias etapas. */
async function createEmptyWorkflow(...args: Parameters<typeof wf.createWorkflow>) {
  const created = await wf.createWorkflow(...args);
  await db.pipelinePhase.deleteMany({ where: { pipelineId: created.id } });
  return created;
}

/** Excluir grupo usado por uma regra de aviso é bloqueado; sem a regra, a exclusão segue. */
describe("Grupos: exclusão com regras de aviso", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let gestor: wf.Viewer;

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `GrpDel ${suffix}`,
      name: "Owner",
      email: `grpdel-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    gestor = { userId: org.user.id, role: "OWNER" };
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: org.organization.id } });
    await db.user.deleteMany({ where: { id: org.user.id } });
  });

  it("bloqueia a exclusão enquanto uma regra avisa o grupo, e libera depois", async () => {
    const orgId = org.organization.id;
    const area = await access.createArea(orgId, { name: `Área ${suffix}` });
    const group = await access.createGroup(orgId, { name: `Portaria ${suffix}`, areaId: area.id });
    const w = await createEmptyWorkflow(orgId, gestor, {
      name: `Fluxo ${suffix}`,
      identifierUnique: false,
      allowBackward: false,
      allowSkipStages: false,
      allowReopen: false,
    });
    const s1 = await wf.createStage(orgId, gestor, { workflowId: w.id, name: "S1" });
    const rule = await wf.createAutomation(orgId, gestor, {
      workflowId: w.id,
      name: "Avisar a portaria",
      enabled: true,
      trigger: { triggerType: "STAGE_ENTERED", stageId: s1.id },
      action: { actionType: "NOTIFY", groupId: group.id },
    });

    await expect(access.deleteGroup(orgId, group.id)).rejects.toMatchObject({ code: "IN_USE" });
    await expect(access.deleteGroup(orgId, group.id)).rejects.toThrow(`"Avisar a portaria"`);
    expect(await db.group.findUnique({ where: { id: group.id } })).not.toBeNull();

    await wf.deleteAutomation(orgId, gestor, rule.id);
    await access.deleteGroup(orgId, group.id);
    expect(await db.group.findUnique({ where: { id: group.id } })).toBeNull();
  });
});
