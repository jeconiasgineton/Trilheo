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
 * Condições compostas (fase d) — integração real contra Postgres.
 * Uma regra de campo pode ter até cinco condições do mesmo formulário, combinadas com E ou OU.
 */
describe("Workflows: condições compostas (E / OU)", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let other: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  const userIds: string[] = [];
  let gestor: wf.Viewer;
  let membro: wf.Viewer;
  let tplId: string;
  let otherTplId: string;
  let recusadoId: string;
  let docaId: string;
  let placaId: string;
  let outroId: string;

  async function makeMember(orgId: string, email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Cond ${suffix}`,
      name: "Owner",
      email: `cond-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    other = await createOrganizationWithOwner({
      organizationName: `Cond Outra ${suffix}`,
      name: "Owner Outra",
      email: `cond-outra-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;
    gestor = { userId: await makeMember(orgId, `cond-gestor-${suffix}@test.local`, "GESTOR"), role: "GESTOR" };
    membro = { userId: await makeMember(orgId, `cond-membro-${suffix}@test.local`, "MEMBRO"), role: "MEMBRO" };

    const tpl = await forms.createTemplate(orgId, org.user.id, { title: `Inspeção ${suffix}` });
    tplId = tpl.id;
    await forms.replaceFields(orgId, {
      templateId: tplId,
      fields: [
        { type: "YES_NO", label: "Recusado?", required: false },
        { type: "YES_NO", label: "Doca limpa?", required: false },
        { type: "TEXT", label: "Placa", required: false },
      ],
    });
    const otherTpl = await forms.createTemplate(orgId, org.user.id, { title: `Outro ${suffix}` });
    otherTplId = otherTpl.id;
    await forms.replaceFields(orgId, {
      templateId: otherTplId,
      fields: [{ type: "YES_NO", label: "Outro?", required: false }],
    });
    const fields = await db.formField.findMany({ where: { templateId: tplId }, select: { id: true, label: true } });
    recusadoId = fields.find((f) => f.label === "Recusado?")!.id;
    docaId = fields.find((f) => f.label === "Doca limpa?")!.id;
    placaId = fields.find((f) => f.label === "Placa")!.id;
    outroId = (await db.formField.findFirstOrThrow({ where: { templateId: otherTplId }, select: { id: true } })).id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [org.organization.id, other.organization.id] } } });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id, other.user.id] } } });
  });

  /** Workflow novo com três etapas; S1 tem o formulário de inspeção. */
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

  it("E: dispara só quando todas as condições batem", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("E");
    await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "Recusado e doca limpa",
      enabled: true,
      trigger: {
        triggerType: "FIELD_VALUE",
        stageId: w.s1,
        templateId: tplId,
        combinator: "AND",
        conditions: [
          { fieldId: recusadoId, op: "eq", value: true },
          { fieldId: docaId, op: "eq", value: false },
        ],
      },
      action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
    });
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [recusadoId]: true, [docaId]: true },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(w.s1);

    await wf.submitCaseForm(orgId, gestor, {
      taskId: c.id,
      templateId: tplId,
      answers: { [recusadoId]: true, [docaId]: false },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(w.s2);
  });

  it("OU: dispara quando pelo menos uma condição bate", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("OU");
    await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "Recusado ou doca suja",
      enabled: true,
      trigger: {
        triggerType: "FIELD_VALUE",
        stageId: w.s1,
        templateId: tplId,
        combinator: "OR",
        conditions: [
          { fieldId: recusadoId, op: "eq", value: true },
          { fieldId: docaId, op: "eq", value: false },
        ],
      },
      action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
    });
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [recusadoId]: false, [docaId]: true },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(w.s1);

    await wf.submitCaseForm(orgId, gestor, {
      taskId: c.id,
      templateId: tplId,
      answers: { [recusadoId]: false, [docaId]: false },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(w.s2);
  });

  it("regra de condição única continua valendo e é gravada na forma de lista", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Antiga");
    const rule = await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "Forma antiga",
      enabled: true,
      trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, fieldId: recusadoId, op: "eq", value: true },
      action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
    });
    const stored = rule.triggerConfig as { conditions?: unknown[]; combinator?: string };
    expect(stored.conditions).toHaveLength(1);
    expect(stored.combinator).toBe("AND");

    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [recusadoId]: true },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(w.s2);
  });

  it("valida o número de condições e as regras de cada uma", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Validação");
    const base = { workflowId: w.workflowId, name: "x", enabled: true, action: { actionType: "MOVE_CASE" as const, targetStageId: w.s2 } };
    const five = Array.from({ length: 5 }, () => ({ fieldId: recusadoId, op: "eq" as const, value: true }));

    await expect(
      wf.createAutomation(orgId, gestor, {
        ...base,
        trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, combinator: "AND", conditions: [] },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    await expect(
      wf.createAutomation(orgId, gestor, {
        ...base,
        trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, combinator: "AND", conditions: [...five, five[0]] },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    // Campo de outro formulário dentro da mesma regra.
    await expect(
      wf.createAutomation(orgId, gestor, {
        ...base,
        trigger: {
          triggerType: "FIELD_VALUE",
          stageId: w.s1,
          templateId: tplId,
          combinator: "AND",
          conditions: [
            { fieldId: recusadoId, op: "eq", value: true },
            { fieldId: outroId, op: "eq", value: true },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    // Operador que não se aplica a um Sim/Não.
    await expect(
      wf.createAutomation(orgId, gestor, {
        ...base,
        trigger: {
          triggerType: "FIELD_VALUE",
          stageId: w.s1,
          templateId: tplId,
          combinator: "OR",
          conditions: [{ fieldId: recusadoId, op: "contains", value: true }],
        },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    // Cinco condições válidas são aceitas.
    const ok = await wf.createAutomation(orgId, gestor, {
      ...base,
      trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, combinator: "OR", conditions: five },
    });
    expect(ok.id).toBeDefined();
  });

  it("simulação mostra o resultado de cada condição e a regra E não dispara", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Simulação");
    const rule = await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "E simulada",
      enabled: false,
      trigger: {
        triggerType: "FIELD_VALUE",
        stageId: w.s1,
        templateId: tplId,
        combinator: "AND",
        conditions: [
          { fieldId: recusadoId, op: "eq", value: true },
          { fieldId: docaId, op: "eq", value: false },
        ],
      },
      action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
    });
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [recusadoId]: true, [docaId]: true },
    });
    const result = await wf.simulateAutomation(orgId, gestor, { automationId: rule.id, taskId: c.id });
    expect(result.fires).toBe(false);
    expect(result.conditions).toEqual([
      { label: "Recusado?", matched: true },
      { label: "Doca limpa?", matched: false },
    ]);
  });

  it("condição de presença convive com comparação na mesma regra", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Presença");
    const rule = await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "Placa preenchida ou recusado",
      enabled: false,
      trigger: {
        triggerType: "FIELD_VALUE",
        stageId: w.s1,
        templateId: tplId,
        combinator: "OR",
        conditions: [
          { fieldId: placaId, op: "filled" },
          { fieldId: recusadoId, op: "eq", value: true },
        ],
      },
      action: { actionType: "FLAG", color: "red" },
    });
    const c = await wf.startCase(orgId, gestor, {
      workflowId: w.workflowId,
      templateId: tplId,
      answers: { [placaId]: "ABC1D23", [recusadoId]: false },
    });
    const result = await wf.simulateAutomation(orgId, gestor, { automationId: rule.id, taskId: c.id });
    expect(result.fires).toBe(true);
    expect(result.conditions).toEqual([
      { label: "Placa", matched: true },
      { label: "Recusado?", matched: false },
    ]);
  });

  it("caso de outra organização e MEMBRO não usam as condições", async () => {
    const orgId = org.organization.id;
    const w = await newWorkflow("Acesso");
    const rule = await wf.createAutomation(orgId, gestor, {
      workflowId: w.workflowId,
      name: "Acesso",
      enabled: false,
      trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, combinator: "AND", conditions: [{ fieldId: recusadoId, op: "eq", value: true }] },
      action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
    });
    await expect(
      wf.createAutomation(orgId, membro, {
        workflowId: w.workflowId,
        name: "MEMBRO",
        enabled: true,
        trigger: { triggerType: "FIELD_VALUE", stageId: w.s1, templateId: tplId, combinator: "AND", conditions: [{ fieldId: recusadoId, op: "eq", value: true }] },
        action: { actionType: "MOVE_CASE", targetStageId: w.s2 },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      wf.simulateAutomation(other.organization.id, { userId: other.user.id, role: "OWNER" }, { automationId: rule.id, taskId: rule.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
