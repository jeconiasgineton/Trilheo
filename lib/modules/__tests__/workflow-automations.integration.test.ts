import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as access from "@/lib/modules/access/service";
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
 * Automações por gatilho (fase b) — integração real contra Postgres.
 * Workflow A: Portaria → Doca → Saída (Doca tem formulário obrigatório).
 * Workflow B: S1 → S2 → S3 → S4, sem formulários obrigatórios (testa encadeamento).
 */
describe("Workflows: automações por gatilho", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let other: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  const userIds: string[] = [];
  let gestor: wf.Viewer;
  let membro: wf.Viewer;
  let membroH: wf.Viewer;
  let membroId: string;
  let groupG: string;

  let portariaTpl: string;
  let docaTpl: string;
  let placaId: string;
  let recusadoId: string;
  let conferidaId: string;
  let docaLimpaId: string;

  let wfA: string;
  let stPortaria: string;
  let stDoca: string;
  let stSaida: string;

  let wfB: string;
  let s1: string;
  let s2: string;
  let s3: string;
  let s4: string;
  let s3AutoId: string;

  async function makeMember(orgId: string, email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Auto ${suffix}`,
      name: "Owner",
      email: `auto-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    other = await createOrganizationWithOwner({
      organizationName: `Auto Outra ${suffix}`,
      name: "Owner Outra",
      email: `auto-outra-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;
    const gestorId = await makeMember(orgId, `auto-gestor-${suffix}@test.local`, "GESTOR");
    membroId = await makeMember(orgId, `auto-membro-${suffix}@test.local`, "MEMBRO");
    const membroHId = await makeMember(orgId, `auto-membroh-${suffix}@test.local`, "MEMBRO");
    gestor = { userId: gestorId, role: "GESTOR" };
    membro = { userId: membroId, role: "MEMBRO" };
    membroH = { userId: membroHId, role: "MEMBRO" };

    const tPortaria = await forms.createTemplate(orgId, org.user.id, { title: `Portaria ${suffix}` });
    const tDoca = await forms.createTemplate(orgId, org.user.id, { title: `Doca ${suffix}` });
    const tSaida = await forms.createTemplate(orgId, org.user.id, { title: `Saída ${suffix}` });
    portariaTpl = tPortaria.id;
    docaTpl = tDoca.id;
    await forms.replaceFields(orgId, {
      templateId: portariaTpl,
      fields: [
        { type: "TEXT", label: "Placa", required: false },
        { type: "YES_NO", label: "Recusado?", required: false },
        { type: "TEXT", label: "Conferida", required: false },
      ],
    });
    await forms.replaceFields(orgId, {
      templateId: docaTpl,
      fields: [{ type: "YES_NO", label: "Doca limpa?", required: true }],
    });
    await forms.replaceFields(orgId, {
      templateId: tSaida.id,
      fields: [{ type: "YES_NO", label: "Conferida?", required: false }],
    });

    const matriz = await access.createArea(orgId, { name: `Matriz ${suffix}` });
    groupG = (await access.createGroup(orgId, { name: `G ${suffix}`, areaId: matriz.id })).id;
    const groupH = (await access.createGroup(orgId, { name: `H ${suffix}`, areaId: matriz.id })).id;
    await access.addGroupMember(orgId, groupG, membroId);
    await access.addGroupMember(orgId, groupH, membroHId);
    for (const id of [portariaTpl, docaTpl, tSaida.id]) {
      await forms.setTemplateAccess(orgId, { templateId: id, areaId: matriz.id, isCorporate: true, groupIds: [groupG, groupH] });
    }
    const pf = await db.formField.findMany({ where: { templateId: portariaTpl }, select: { id: true, label: true } });
    placaId = pf.find((f) => f.label === "Placa")!.id;
    recusadoId = pf.find((f) => f.label === "Recusado?")!.id;
    conferidaId = pf.find((f) => f.label === "Conferida")!.id;
    docaLimpaId = (await db.formField.findFirst({ where: { templateId: docaTpl }, select: { id: true } }))!.id;

    // Workflow A
    wfA = (await createEmptyWorkflow(orgId, gestor, { name: `A ${suffix}`, identifierUnique: false, allowBackward: false, allowSkipStages: false, allowReopen: false })).id;
    stPortaria = (await wf.createStage(orgId, gestor, { workflowId: wfA, name: "Portaria" })).id;
    stDoca = (await wf.createStage(orgId, gestor, { workflowId: wfA, name: "Doca" })).id;
    stSaida = (await wf.createStage(orgId, gestor, { workflowId: wfA, name: "Saída" })).id;
    await wf.setStageForms(orgId, gestor, { stageId: stPortaria, forms: [{ templateId: portariaTpl, required: true }] });
    await wf.setStageForms(orgId, gestor, { stageId: stDoca, forms: [{ templateId: docaTpl, required: true }] });
    await wf.setStageForms(orgId, gestor, { stageId: stSaida, forms: [{ templateId: tSaida.id, required: false }] });

    // Workflow B (encadeamento)
    wfB = (await createEmptyWorkflow(orgId, gestor, { name: `B ${suffix}`, identifierUnique: false, allowBackward: false, allowSkipStages: false, allowReopen: false })).id;
    s1 = (await wf.createStage(orgId, gestor, { workflowId: wfB, name: "S1" })).id;
    s2 = (await wf.createStage(orgId, gestor, { workflowId: wfB, name: "S2" })).id;
    s3 = (await wf.createStage(orgId, gestor, { workflowId: wfB, name: "S3" })).id;
    s4 = (await wf.createStage(orgId, gestor, { workflowId: wfB, name: "S4" })).id;
    await wf.setStageForms(orgId, gestor, { stageId: s1, forms: [{ templateId: portariaTpl, required: false }] });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [org.organization.id, other.organization.id] } } });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id, other.user.id] } } });
  });

  async function automate(input: {
    workflowId: string;
    name: string;
    trigger: Parameters<typeof wf.createAutomation>[2]["trigger"];
    action: Parameters<typeof wf.createAutomation>[2]["action"];
  }) {
    return wf.createAutomation(org.organization.id, gestor, { ...input, enabled: true });
  }

  async function disable(automationId: string) {
    await wf.updateAutomation(org.organization.id, gestor, { id: automationId, enabled: false });
  }

  it("campo com valor move o caso no envio que dispara a automação", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Recusado → Doca",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: recusadoId, op: "eq", value: true },
      action: { actionType: "MOVE_CASE", targetStageId: stDoca },
    });
    const c = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [recusadoId]: true },
    });
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id }, include: { transitions: true } });
    expect(row.phaseId).toBe(stDoca);
    const tr = row.transitions.find((t) => t.automationId === a.id);
    expect(tr).toBeDefined();
    expect(tr!.actorId).toBeNull();
    expect(tr!.toStageId).toBe(stDoca);
    const run = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: a.id } });
    expect(run?.result).toBe("ok");
    await disable(a.id);
  });

  it("não dispara quando a resposta não casa com o valor configurado", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Recusado = Sim (teste negativo)",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: recusadoId, op: "eq", value: true },
      action: { actionType: "MOVE_CASE", targetStageId: stDoca },
    });
    const c = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [recusadoId]: false },
    });
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.phaseId).toBe(stPortaria);
    expect(await db.workflowAutomationRun.count({ where: { taskId: c.id } })).toBe(0);
    await disable(a.id);
  });

  it("automação que tentaria pular etapa é bloqueada, e o envio continua salvo", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Recusado → Saída (pula Doca)",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: recusadoId, op: "eq", value: true },
      action: { actionType: "MOVE_CASE", targetStageId: stSaida },
    });
    const c = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [recusadoId]: true },
    });
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.phaseId).toBe(stPortaria);
    const run = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: a.id } });
    expect(run?.result).toBe("blocked");
    expect(run?.detail).toMatch(/pular etapas/);
    expect(await db.formSubmission.count({ where: { taskId: c.id } })).toBe(1);
    await disable(a.id);
  });

  it("entrar em etapa dispara automação, que fica bloqueada sem o formulário obrigatório da etapa", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Entrou na Doca → Saída",
      trigger: { triggerType: "STAGE_ENTERED", stageId: stDoca },
      action: { actionType: "MOVE_CASE", targetStageId: stSaida },
    });
    const c = await wf.startCase(org.organization.id, membro, { workflowId: wfA, templateId: portariaTpl, answers: {} });
    await wf.moveCase(org.organization.id, membro, c.id, stDoca);

    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.phaseId).toBe(stDoca);
    const run = await db.workflowAutomationRun.findFirst({ where: { taskId: c.id, automationId: a.id } });
    expect(run?.result).toBe("blocked");
    expect(run?.detail).toMatch(/Doca/);

    // Depois do formulário obrigatório da Doca, o usuário avança; a automação não é reexecutada.
    await wf.submitCaseForm(org.organization.id, membro, {
      taskId: c.id,
      templateId: docaTpl,
      answers: { [docaLimpaId]: true },
    });
    await wf.moveCase(org.organization.id, membro, c.id, stSaida);
    const after = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.phaseId).toBe(stSaida);
    await disable(a.id);
  });

  it("automação não encadeia: o destino de uma automação não dispara outras entradas na mesma rodada", async () => {
    const toS3 = await automate({
      workflowId: wfB,
      name: "S2 → S3",
      trigger: { triggerType: "STAGE_ENTERED", stageId: s2 },
      action: { actionType: "MOVE_CASE", targetStageId: s3 },
    });
    s3AutoId = (
      await automate({
        workflowId: wfB,
        name: "S3 → S4",
        trigger: { triggerType: "STAGE_ENTERED", stageId: s3 },
        action: { actionType: "MOVE_CASE", targetStageId: s4 },
      })
    ).id;
    const c = await wf.startCase(org.organization.id, membro, { workflowId: wfB, templateId: portariaTpl, answers: {} });
    await wf.moveCase(org.organization.id, membro, c.id, s2);

    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.phaseId).toBe(s3);
    expect(await db.workflowAutomationRun.count({ where: { taskId: c.id, automationId: s3AutoId } })).toBe(0);
    await disable(toS3.id);
    await disable(s3AutoId);
  });

  it("alerta e aviso: a cor do caso e a notificação aparecem para o grupo certo", async () => {
    const flag = await automate({
      workflowId: wfA,
      name: "Alerta na Saída",
      trigger: { triggerType: "STAGE_ENTERED", stageId: stSaida },
      action: { actionType: "FLAG", color: "amber" },
    });
    const notify = await automate({
      workflowId: wfA,
      name: "Aviso à operação",
      trigger: { triggerType: "STAGE_ENTERED", stageId: stSaida },
      action: { actionType: "NOTIFY", groupId: groupG },
    });
    const c = await wf.startCase(org.organization.id, membro, { workflowId: wfA, templateId: portariaTpl, answers: {} });
    await wf.moveCase(org.organization.id, membro, c.id, stDoca);
    await wf.submitCaseForm(org.organization.id, membro, { taskId: c.id, templateId: docaTpl, answers: { [docaLimpaId]: true } });
    await wf.moveCase(org.organization.id, membro, c.id, stSaida);

    const view = await wf.describeCase(org.organization.id, membro, c.id);
    expect(view.task.flagColor).toBe("amber");

    const boardMembro = await wf.getBoard(org.organization.id, membro, wfA);
    expect(boardMembro.notifications.some((n) => n.message.includes("Aviso à operação"))).toBe(true);
    const boardH = await wf.getBoard(org.organization.id, membroH, wfA);
    expect(boardH.notifications.some((n) => n.message.includes("Aviso à operação"))).toBe(false);
    await disable(flag.id);
    await disable(notify.id);
  });

  it("caso parado: roda uma vez por entrada na etapa e só depois do prazo", async () => {
    const idle = await automate({
      workflowId: wfA,
      name: "Parado na Saída",
      trigger: { triggerType: "CASE_IDLE", stageId: stSaida, days: 2 },
      action: { actionType: "FLAG", color: "red" },
    });
    const c = await wf.startCase(org.organization.id, membro, { workflowId: wfA, templateId: portariaTpl, answers: {} });
    await wf.moveCase(org.organization.id, membro, c.id, stDoca);
    await wf.submitCaseForm(org.organization.id, membro, { taskId: c.id, templateId: docaTpl, answers: { [docaLimpaId]: true } });
    await wf.moveCase(org.organization.id, membro, c.id, stSaida);

    const DAY = 24 * 60 * 60 * 1000;
    await wf.runIdleAutomations(new Date(Date.now() + 1 * DAY));
    expect(await db.workflowAutomationRun.count({ where: { taskId: c.id, automationId: idle.id } })).toBe(0);

    const later = new Date(Date.now() + 3 * DAY);
    await wf.runIdleAutomations(later);
    await wf.runIdleAutomations(later);
    expect(await db.workflowAutomationRun.count({ where: { taskId: c.id, automationId: idle.id } })).toBe(1);
    const row = await db.task.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.flagColor).toBe("red");
    await disable(idle.id);
  });

  it("valida gatilhos e ações: comparação, ordem das etapas e referências de outra organização", async () => {
    await expect(
      automate({
        workflowId: wfA,
        name: "x",
        trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: recusadoId, op: "gt", value: 1 },
        action: { actionType: "FLAG", color: "blue" },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    await expect(
      automate({
        workflowId: wfA,
        name: "x",
        trigger: { triggerType: "STAGE_ENTERED", stageId: stSaida },
        action: { actionType: "MOVE_CASE", targetStageId: stDoca },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    await expect(
      automate({
        workflowId: wfA,
        name: "x",
        trigger: { triggerType: "STAGE_ENTERED", stageId: stPortaria },
        action: { actionType: "NOTIFY", groupId: "grupo-inexistente" },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });

    const outraEtapa = await createEmptyWorkflow(other.organization.id, { userId: other.user.id, role: "OWNER" }, {
      name: "Outra", identifierUnique: false, allowBackward: false, allowSkipStages: false, allowReopen: false,
    });
    const outraStage = await wf.createStage(other.organization.id, { userId: other.user.id, role: "OWNER" }, { workflowId: outraEtapa.id, name: "X" });
    await expect(
      automate({
        workflowId: wfA,
        name: "x",
        trigger: { triggerType: "STAGE_ENTERED", stageId: outraStage.id },
        action: { actionType: "FLAG", color: "green" },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("MEMBRO não cria automação e etapa usada por automação não pode ser excluída", async () => {
    await expect(
      wf.createAutomation(org.organization.id, membro, {
        workflowId: wfA,
        name: "x",
        enabled: true,
        trigger: { triggerType: "STAGE_ENTERED", stageId: stDoca },
        action: { actionType: "FLAG", color: "blue" },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const guard = await automate({
      workflowId: wfB,
      name: "Usa S4",
      trigger: { triggerType: "STAGE_ENTERED", stageId: s3 },
      action: { actionType: "MOVE_CASE", targetStageId: s4 },
    });
    await expect(wf.deleteStage(org.organization.id, gestor, s4)).rejects.toMatchObject({ code: "INVALID" });
    await disable(guard.id);
  });

  it("contém: texto que contém o trecho dispara a automação, sem diferenciar maiúsculas", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Placa contém d23",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: placaId, op: "contains", value: "d23" },
      action: { actionType: "MOVE_CASE", targetStageId: stDoca },
    });
    const c = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [placaId]: "abc1D23" },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: c.id } })).phaseId).toBe(stDoca);
    await disable(a.id);
  });

  it("compara com outro campo do mesmo formulário: só dispara quando as respostas são iguais", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Placa = conferida",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: placaId, op: "eq", otherFieldId: conferidaId },
      action: { actionType: "MOVE_CASE", targetStageId: stDoca },
    });
    const igual = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [placaId]: "ABC1D23", [conferidaId]: "ABC1D23" },
    });
    const diferente = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [placaId]: "ABC1D23", [conferidaId]: "XYZ9999" },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: igual.id } })).phaseId).toBe(stDoca);
    expect((await db.task.findUniqueOrThrow({ where: { id: diferente.id } })).phaseId).toBe(stPortaria);
    await disable(a.id);
  });

  it("sem valor de comparação: verifica só se o campo está vazio", async () => {
    const a = await automate({
      workflowId: wfA,
      name: "Conferida vazia",
      trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: conferidaId, op: "empty" },
      action: { actionType: "MOVE_CASE", targetStageId: stDoca },
    });
    const vazio = await wf.startCase(org.organization.id, membro, { workflowId: wfA, templateId: portariaTpl, answers: {} });
    const preenchido = await wf.startCase(org.organization.id, membro, {
      workflowId: wfA,
      templateId: portariaTpl,
      answers: { [conferidaId]: "ok" },
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: vazio.id } })).phaseId).toBe(stDoca);
    expect((await db.task.findUniqueOrThrow({ where: { id: preenchido.id } })).phaseId).toBe(stPortaria);
    await disable(a.id);
  });

  it("valida a combinação de operador, valor e campo de comparação", async () => {
    const base = { workflowId: wfA, name: "x", enabled: true, action: { actionType: "FLAG" as const, color: "blue" as const } };
    const trig = (extra: object) => ({ triggerType: "FIELD_VALUE" as const, stageId: stPortaria, templateId: portariaTpl, fieldId: placaId, ...extra });

    // presença não recebe valor
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: trig({ op: "filled", value: "x" }) } as never)).rejects.toMatchObject({ code: "INVALID" });
    // comparação sem valor nem campo
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: trig({ op: "eq" }) } as never)).rejects.toMatchObject({ code: "INVALID" });
    // valor e campo ao mesmo tempo
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: trig({ op: "eq", value: "x", otherFieldId: conferidaId }) } as never)).rejects.toMatchObject({ code: "INVALID" });
    // operador que não existe para o tipo (contém em Sim/Não)
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: { triggerType: "FIELD_VALUE", stageId: stPortaria, templateId: portariaTpl, fieldId: recusadoId, op: "contains", value: true } } as never)).rejects.toMatchObject({ code: "INVALID" });
    // campo de comparação de outro tipo
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: trig({ op: "eq", otherFieldId: recusadoId }) } as never)).rejects.toMatchObject({ code: "INVALID" });
    // campo comparado com ele mesmo
    await expect(wf.createAutomation(org.organization.id, gestor, { ...base, trigger: trig({ op: "eq", otherFieldId: placaId }) } as never)).rejects.toMatchObject({ code: "INVALID" });
  });
});
