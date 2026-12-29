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
 * Workflows (fase a) — integração real contra Postgres.
 * Cenário: Portaria → Doca → Saída. Formulários: Portaria (placa + data,
 * obrigatórios), Doca (checklist obrigatório), Saída (opcional).
 */
describe("Workflows: etapas, formulários por etapa, bloqueio e casos", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let other: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let ownerViewer: wf.Viewer;
  let gestorViewer: wf.Viewer;
  let membroViewer: wf.Viewer;
  let outsiderViewer: wf.Viewer;
  let membroId: string;
  let gestorId: string;
  const userIds: string[] = [];

  let portariaTpl: string;
  let docaTpl: string;
  let saidaTpl: string;
  let placaId: string;
  let dataId: string;

  let workflowId: string;
  let stagePortaria: string;
  let stageDoca: string;
  let stageSaida: string;

  async function makeMember(orgId: string, email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  async function fieldIds(templateId: string) {
    return db.formField.findMany({ where: { templateId }, orderBy: { order: "asc" }, select: { id: true, label: true } });
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Workflow ${suffix}`,
      name: "Owner",
      email: `wf-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    other = await createOrganizationWithOwner({
      organizationName: `Workflow Outra ${suffix}`,
      name: "Owner Outra",
      email: `wf-outra-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;

    gestorId = await makeMember(orgId, `wf-gestor-${suffix}@test.local`, "GESTOR");
    membroId = await makeMember(orgId, `wf-membro-${suffix}@test.local`, "MEMBRO");
    const outsiderId = await makeMember(other.organization.id, `wf-fora-${suffix}@test.local`, "MEMBRO");

    ownerViewer = { userId: org.user.id, role: "OWNER" };
    gestorViewer = { userId: gestorId, role: "GESTOR" };
    membroViewer = { userId: membroId, role: "MEMBRO" };
    outsiderViewer = { userId: outsiderId, role: "MEMBRO" };

    const tPortaria = await forms.createTemplate(orgId, org.user.id, { title: `Portaria ${suffix}` });
    const tDoca = await forms.createTemplate(orgId, org.user.id, { title: `Doca ${suffix}` });
    const tSaida = await forms.createTemplate(orgId, org.user.id, { title: `Saída ${suffix}` });
    portariaTpl = tPortaria.id;
    docaTpl = tDoca.id;
    saidaTpl = tSaida.id;

    await forms.replaceFields(orgId, {
      templateId: portariaTpl,
      fields: [
        { type: "TEXT", label: "Placa", required: true },
        { type: "DATE", label: "Data", required: true },
        { type: "TEXT", label: "Observação", required: false },
      ],
    });
    await forms.replaceFields(orgId, {
      templateId: docaTpl,
      fields: [{ type: "YES_NO", label: "Doca limpa?", required: true }],
    });
    await forms.replaceFields(orgId, {
      templateId: saidaTpl,
      fields: [{ type: "YES_NO", label: "Saída conferida?", required: false }],
    });

    // Membro pertence a um grupo; formulários precisam de liberação de grupo.
    // Corporativos liberam o grupo de qualquer área, então o teste não depende de área.
    const matriz = await access.createArea(orgId, { name: `Matriz ${suffix}` });
    const grupo = await access.createGroup(orgId, { name: `Operação ${suffix}`, areaId: matriz.id });
    await access.addGroupMember(orgId, grupo.id, membroId);
    for (const id of [portariaTpl, docaTpl, saidaTpl]) {
      await forms.setTemplateAccess(orgId, { templateId: id, areaId: matriz.id, isCorporate: true, groupIds: [grupo.id] });
    }

    const pf = await fieldIds(portariaTpl);
    placaId = pf.find((f) => f.label === "Placa")!.id;
    dataId = pf.find((f) => f.label === "Data")!.id;

    const wfRow = await createEmptyWorkflow(orgId, gestorViewer, {
      name: "Portaria → Doca → Saída",
      identifierUnique: true,
      allowBackward: false,
      allowSkipStages: false,
      allowReopen: false,
    });
    workflowId = wfRow.id;

    stagePortaria = (await wf.createStage(orgId, gestorViewer, { workflowId, name: "Portaria" })).id;
    stageDoca = (await wf.createStage(orgId, gestorViewer, { workflowId, name: "Doca" })).id;
    stageSaida = (await wf.createStage(orgId, gestorViewer, { workflowId, name: "Saída" })).id;

    await wf.setStageForms(orgId, gestorViewer, {
      stageId: stagePortaria,
      forms: [{ templateId: portariaTpl, required: true }],
    });
    await wf.setStageForms(orgId, gestorViewer, {
      stageId: stageDoca,
      forms: [{ templateId: docaTpl, required: true }],
    });
    await wf.setStageForms(orgId, gestorViewer, {
      stageId: stageSaida,
      forms: [{ templateId: saidaTpl, required: false }],
    });

    await wf.updateWorkflow(orgId, gestorViewer, { id: workflowId, identifierFieldIds: [placaId, dataId] });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [org.organization.id, other.organization.id] } } });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id, other.user.id] } } });
  });

  async function setFlags(flags: Partial<{ allowBackward: boolean; allowSkipStages: boolean; allowReopen: boolean }>) {
    await wf.updateWorkflow(org.organization.id, gestorViewer, { id: workflowId, ...flags });
  }

  async function startCase(placa: string, data = "2026-12-13") {
    return wf.startCase(org.organization.id, membroViewer, {
      workflowId,
      templateId: portariaTpl,
      answers: { [placaId]: placa, [dataId]: data },
    });
  }

  it("cria o caso com chave composta normalizada e vincula o primeiro envio à etapa", async () => {
    const caseRow = await startCase("  abc 1d23 ");
    expect(caseRow.identifier).toBe("ABC 1D23|2026-12-13");
    expect(caseRow.phaseId).toBe(stagePortaria);

    const sub = await db.formSubmission.findFirst({ where: { taskId: caseRow.id } });
    expect(sub).not.toBeNull();
    expect(sub!.stageId).toBe(stagePortaria);
    expect(sub!.templateId).toBe(portariaTpl);
  });

  it("identifierUnique recusa segundo caso aberto com a mesma chave e aceita outra data", async () => {
    await startCase("ZZZ9Z99", "2026-01-01");
    await expect(startCase("ZZZ9Z99", "2026-01-01")).rejects.toMatchObject({ code: "DUPLICATE_KEY" });
    await expect(startCase("ZZZ9Z99", "2026-01-02")).resolves.toBeDefined();
  });

  it("recusa iniciar caso com formulário que não é da primeira etapa", async () => {
    await expect(
      wf.startCase(org.organization.id, membroViewer, {
        workflowId,
        templateId: docaTpl,
        answers: {},
      }),
    ).rejects.toMatchObject({ code: "FORM_NOT_IN_STAGE" });
  });

  it("bloqueia avanço até o obrigatório da etapa atual, e libera depois do envio", async () => {
    const caseRow = await startCase("BLK0001", "2026-03-03");

    // Portaria já tem envio desde a entrada (criação do caso): avanço liberado.
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca);

    // Doca exige checklist: avanço para Saída deve ser bloqueado.
    await expect(wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageSaida))
      .rejects.toMatchObject({ code: "REQUIREMENTS_PENDING" });

    await wf.submitCaseForm(org.organization.id, membroViewer, {
      taskId: caseRow.id,
      templateId: docaTpl,
      answers: { [(await fieldIds(docaTpl))[0].id]: true },
    });
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageSaida);
    const after = await db.task.findUnique({ where: { id: caseRow.id } });
    expect(after!.phaseId).toBe(stageSaida);
  });

  it("recusa enviar formulário que não é da etapa atual do caso", async () => {
    const caseRow = await startCase("NOTIN01", "2026-04-04");
    await expect(
      wf.submitCaseForm(org.organization.id, membroViewer, {
        taskId: caseRow.id,
        templateId: saidaTpl,
        answers: {},
      }),
    ).rejects.toMatchObject({ code: "FORM_NOT_IN_STAGE" });
  });

  it("pular etapas é recusado por padrão e aceito quando o gestor liga a flag", async () => {
    const caseRow = await startCase("SKIP001", "2026-05-05");
    await expect(wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageSaida))
      .rejects.toMatchObject({ code: "SKIP_NOT_ALLOWED" });

    await setFlags({ allowSkipStages: true });
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageSaida);
    const t = await db.workflowCaseTransition.findFirst({ where: { taskId: caseRow.id, toStageId: stageSaida } });
    expect(t!.skipped).toBe(true);
    await setFlags({ allowSkipStages: false });
  });

  it("voltar: recusado sem flag; com flag, só gestor move, e exige de novo o obrigatório da etapa de destino", async () => {
    const caseRow = await startCase("BACK001", "2026-06-06");
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca);

    await expect(wf.moveCase(org.organization.id, gestorViewer, caseRow.id, stagePortaria))
      .rejects.toMatchObject({ code: "BACKWARD_NOT_ALLOWED" });

    await setFlags({ allowBackward: true });
    await expect(wf.moveCase(org.organization.id, membroViewer, caseRow.id, stagePortaria))
      .rejects.toMatchObject({ code: "FORBIDDEN" });

    await wf.moveCase(org.organization.id, gestorViewer, caseRow.id, stagePortaria);

    // Voltou para Portaria: o envio antigo não libera mais a etapa; precisa de novo envio após a entrada.
    await expect(wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca))
      .rejects.toMatchObject({ code: "REQUIREMENTS_PENDING" });

    await wf.submitCaseForm(org.organization.id, membroViewer, {
      taskId: caseRow.id,
      templateId: portariaTpl,
      answers: { [placaId]: "BACK001", [dataId]: "2026-06-06" },
    });
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca);
    await setFlags({ allowBackward: false });
  });

  it("concluir na última etapa exige obrigatórios; reabrir é só gestor e só com flag", async () => {
    const caseRow = await startCase("DONE001", "2026-07-07");
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca);
    await wf.submitCaseForm(org.organization.id, membroViewer, {
      taskId: caseRow.id,
      templateId: docaTpl,
      answers: { [(await fieldIds(docaTpl))[0].id]: true },
    });
    await wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageSaida);

    await wf.completeCase(org.organization.id, membroViewer, caseRow.id);
    const done = await db.task.findUnique({ where: { id: caseRow.id } });
    expect(done!.completedAt).not.toBeNull();

    await expect(wf.moveCase(org.organization.id, gestorViewer, caseRow.id, stageDoca))
      .rejects.toMatchObject({ code: "REOPEN_NOT_ALLOWED" });

    await setFlags({ allowReopen: true });
    await expect(wf.moveCase(org.organization.id, membroViewer, caseRow.id, stageDoca))
      .rejects.toMatchObject({ code: "FORBIDDEN" });

    await wf.moveCase(org.organization.id, gestorViewer, caseRow.id, stageDoca);
    const reopened = await db.task.findUnique({ where: { id: caseRow.id } });
    expect(reopened!.completedAt).toBeNull();
    const t = await db.workflowCaseTransition.findFirst({ where: { taskId: caseRow.id, reopened: true } });
    expect(t).not.toBeNull();
    await setFlags({ allowReopen: false });
  });

  it("isola organizações: usuário de outra organização não vê o workflow nem o caso", async () => {
    const caseRow = await startCase("ISOL001", "2026-08-08");
    await expect(wf.getBoard(other.organization.id, outsiderViewer, workflowId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(wf.describeCase(other.organization.id, outsiderViewer, caseRow.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("membro não configura workflow", async () => {
    await expect(
      createEmptyWorkflow(org.organization.id, membroViewer, {
        name: "Indevido",
        identifierUnique: false,
        allowBackward: false,
        allowSkipStages: false,
        allowReopen: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("não aceita formulário de outra organização nas etapas", async () => {
    const otherTpl = await forms.createTemplate(other.organization.id, other.user.id, { title: "Alheio" });
    await expect(
      wf.setStageForms(org.organization.id, gestorViewer, {
        stageId: stageSaida,
        forms: [{ templateId: otherTpl.id, required: true }],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("não exclui workflow que já tem casos", async () => {
    await expect(wf.deleteWorkflow(org.organization.id, gestorViewer, workflowId))
      .rejects.toMatchObject({ code: "HAS_CASES" });
  });
});
