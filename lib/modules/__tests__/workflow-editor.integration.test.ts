import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as forms from "@/lib/modules/forms/service";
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

/**
 * Editor visual de regras (fase c) — integração real contra Postgres.
 * Reordenar as regras de uma etapa e simular uma regra sobre um caso, sem gravar.
 */
describe("Workflows: ordem das regras e simulação", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let other: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  const userIds: string[] = [];
  let gestor: wf.Viewer;
  let membro: wf.Viewer;
  let otherOwner: wf.Viewer;
  let tplId: string;
  let aprovadoId: string;

  async function makeMember(orgId: string, email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Editor ${suffix}`,
      name: "Owner",
      email: `editor-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    other = await createOrganizationWithOwner({
      organizationName: `Editor Outra ${suffix}`,
      name: "Owner Outra",
      email: `editor-outra-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;
    gestor = { userId: await makeMember(orgId, `editor-gestor-${suffix}@test.local`, "GESTOR"), role: "GESTOR" };
    membro = { userId: await makeMember(orgId, `editor-membro-${suffix}@test.local`, "MEMBRO"), role: "MEMBRO" };
    otherOwner = { userId: other.user.id, role: "OWNER" };

    const tpl = await forms.createTemplate(orgId, org.user.id, { title: `Aprovação ${suffix}` });
    tplId = tpl.id;
    await forms.replaceFields(orgId, {
      templateId: tplId,
      fields: [{ type: "YES_NO", label: "Aprovado?", required: false }],
    });
    aprovadoId = (await db.formField.findFirstOrThrow({ where: { templateId: tplId }, select: { id: true } })).id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [org.organization.id, other.organization.id] } } });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id, other.user.id] } } });
  });

  /** Workflow novo com três etapas (S1 tem o formulário de aprovação). Cada teste usa o seu. */
  async function newWorkflow(label: string) {
    const orgId = org.organization.id;
    const workflowId = (
      await createEmptyWorkflow(orgId, gestor, {
        name: `${label} ${suffix}`,
        identifierUnique: false,
        allowBackward: false,
        allowSkipStages: true,
        allowReopen: false,
      })
    ).id;
    const s1 = (await wf.createStage(orgId, gestor, { workflowId, name: "S1" })).id;
    const s2 = (await wf.createStage(orgId, gestor, { workflowId, name: "S2" })).id;
    const s3 = (await wf.createStage(orgId, gestor, { workflowId, name: "S3" })).id;
    await wf.setStageForms(orgId, gestor, { stageId: s1, forms: [{ templateId: tplId, required: false }] });
    return { workflowId, s1, s2, s3 };
  }

  /** Regra de campo na etapa `stageId` que move para `targetStageId` quando "Aprovado?" = sim. */
  function approvalRule(
    workflowId: string,
    stageId: string,
    targetStageId: string,
    name: string,
    enabled: boolean,
  ) {
    return wf.createAutomation(org.organization.id, gestor, {
      workflowId,
      name,
      enabled,
      trigger: { triggerType: "FIELD_VALUE", stageId, templateId: tplId, fieldId: aprovadoId, op: "eq", value: true },
      action: { actionType: "MOVE_CASE", targetStageId },
    });
  }

  async function countsFor(workflowId: string, taskId: string, automationId: string) {
    const orgId = org.organization.id;
    return {
      cases: await db.task.count({ where: { workflowId, organizationId: orgId } }),
      caseStage: (await db.task.findUniqueOrThrow({ where: { id: taskId } })).phaseId,
      transitions: await db.workflowCaseTransition.count({ where: { taskId, organizationId: orgId } }),
      submissions: await db.formSubmission.count({ where: { taskId, organizationId: orgId } }),
      runs: await db.workflowAutomationRun.count({ where: { automationId, organizationId: orgId } }),
      notifications: await db.workflowNotification.count({ where: { workflowId, organizationId: orgId } }),
    };
  }

  it("reordenar muda a regra que vence no envio", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Ordem");
    const r1 = await approvalRule(w.workflowId, w.s1, w.s2, "Vai para S2", false);
    const r2 = await approvalRule(w.workflowId, w.s1, w.s3, "Vai para S3", false);
    expect(r1.order).toBe(0);
    expect(r2.order).toBe(1);

    await wf.reorderAutomations(orgId, gestor, { workflowId: w.workflowId, stageId: w.s1, orderedIds: [r2.id, r1.id] });
    const after = await db.workflowAutomation.findMany({ where: { workflowId: w.workflowId }, orderBy: { order: "asc" } });
    expect(after.map((a) => a.id)).toEqual([r2.id, r1.id]);

    await wf.updateAutomation(orgId, gestor, { id: r1.id, enabled: true });
    await wf.updateAutomation(orgId, gestor, { id: r2.id, enabled: true });
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [aprovadoId]: true },
    });
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id }, include: { transitions: true } });
    expect(row.phaseId).toBe(w.s3);
    expect(row.transitions.find((t) => t.automationId === r2.id)).toBeDefined();
    const runR1 = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: r1.id } });
    expect(runR1?.result).toBe("skipped");
  });

  it("reordenar recusa lista que não bate com a etapa, MEMBRO e outra organização", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Validação");
    const r1 = await approvalRule(w.workflowId, w.s1, w.s2, "R1", false);
    const r3 = await wf.createAutomation(org.organization.id, gestor, {
      workflowId: w.workflowId,
      name: "R3 na S2",
      enabled: false,
      trigger: { triggerType: "STAGE_ENTERED", stageId: w.s2 },
      action: { actionType: "FLAG", color: "red" },
    });

    // id de outra etapa dentro da lista
    await expect(
      wf.reorderAutomations(orgId, gestor, { workflowId: w.workflowId, stageId: w.s1, orderedIds: [r1.id, r3.id] }),
    ).rejects.toMatchObject({ code: "INVALID" });
    // repetido
    await expect(
      wf.reorderAutomations(orgId, gestor, { workflowId: w.workflowId, stageId: w.s1, orderedIds: [r1.id, r1.id] }),
    ).rejects.toMatchObject({ code: "INVALID" });
    // etapa de outra organização
    await expect(
      wf.reorderAutomations(other.organization.id, otherOwner, { workflowId: w.workflowId, stageId: w.s1, orderedIds: [r1.id] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    // MEMBRO
    await expect(
      wf.reorderAutomations(orgId, membro, { workflowId: w.workflowId, stageId: w.s1, orderedIds: [r1.id] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("simular uma regra desligada mostra o resultado e não grava nada", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Simular");
    const r1 = await approvalRule(w.workflowId, w.s1, w.s2, "Vai para S2", false);
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [aprovadoId]: true },
    });
    const before = await countsFor(w.workflowId, c.id, r1.id);
    expect(before.caseStage).toBe(w.s1);

    const result = await wf.simulateAutomation(orgId, gestor, { automationId: r1.id, taskId: c.id });
    expect(result).toMatchObject({ enabled: false, fires: true, outcome: "ok", winner: null });
    expect(result.detail).toContain("S2");

    expect(await countsFor(w.workflowId, c.id, r1.id)).toEqual(before);
  });

  it("simulação com a última resposta positiva mostra a regra vencedora antes do envio", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Prévia");
    const r1 = await approvalRule(w.workflowId, w.s1, w.s2, "Vai para S2", false);
    const r2 = await approvalRule(w.workflowId, w.s1, w.s3, "Vai para S3", false);
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [aprovadoId]: true },
    });
    await wf.updateAutomation(orgId, gestor, { id: r1.id, enabled: true });
    await wf.updateAutomation(orgId, gestor, { id: r2.id, enabled: true });

    const sim1 = await wf.simulateAutomation(orgId, gestor, { automationId: r1.id, taskId: c.id });
    const sim2 = await wf.simulateAutomation(orgId, gestor, { automationId: r2.id, taskId: c.id });
    expect(sim1).toMatchObject({ fires: true, outcome: "ok", winner: null });
    expect(sim2).toMatchObject({ fires: true, outcome: "skipped", winner: { id: r1.id, name: "Vai para S2" } });
    expect(sim2.detail).toContain("Vai para S2");

    // A execução real segue a simulação: a primeira regra move, a segunda fica "skipped".
    await wf.submitCaseForm(orgId, gestor, { taskId: c.id, templateId: tplId, answers: { [aprovadoId]: true } });
    const run1 = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: r1.id } });
    const run2 = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: r2.id } });
    expect(run1?.result).toBe("ok");
    expect(run2?.result).toBe("skipped");
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.phaseId).toBe(w.s2);
  });

  it("regra de outra etapa não dispara, e caso de outra organização não pode ser simulado", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Etapa");
    const r1 = await approvalRule(w.workflowId, w.s1, w.s2, "R1", false);
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [aprovadoId]: true },
    });
    await wf.updateAutomation(orgId, gestor, { id: r1.id, enabled: true }); // já está na S1
    await wf.moveCase(orgId, gestor, c.id, w.s2);

    const sim = await wf.simulateAutomation(orgId, gestor, { automationId: r1.id, taskId: c.id });
    expect(sim).toMatchObject({ fires: false, outcome: "none" });

    await expect(
      wf.simulateAutomation(other.organization.id, otherOwner, { automationId: r1.id, taskId: c.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      wf.simulateAutomation(orgId, membro, { automationId: r1.id, taskId: c.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
