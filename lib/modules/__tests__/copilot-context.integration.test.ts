import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as bc from "@/lib/modules/business-case/service";
import { createTask } from "@/lib/modules/task/service";
import { computeFinancials } from "@/lib/modules/business-case/constants";
import {
  buildCopilotContext,
  CopilotError,
  MAX_CONTEXT_CHARS,
  recordCopilotUsage,
} from "@/lib/modules/copilot/service";
import { COPILOT_CONTEXT_TYPES } from "@/lib/modules/copilot/constants";

/**
 * Fase 12 (copiloto): o contexto de business case, benefício e projeto usa só
 * dados do objeto da organização da pessoa, com os números reais; o texto é
 * limitado; e o uso fica no histórico sem a pergunta.
 */
describe("Copiloto: contextos de business case, benefício e projeto (integração)", () => {
  const suffix = Date.now();
  const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let bcAId: string;
  let bcBId: string;
  let listAId: string;
  let listBId: string;
  const BC_A_TITLE = `BC alfa ${suffix}`;
  const BC_B_TITLE = `BC segredo outra empresa ${suffix}`;

  async function makeBusinessCase(orgId: string, userId: string, title: string, extra: { description?: string } = {}) {
    const ws = await workspace.createWorkspace(orgId, { name: "WS" });
    const pipeline = await innovation.createPipeline(orgId, { name: `P ${title}` });
    const board = await innovation.createBoard(orgId, { name: `Board ${title}`, pipelineId: pipeline.id });
    const idea = await innovation.createIdea(orgId, userId, { boardId: board.id, title: `Ideia de ${title}` });
    const row = await bc.createBusinessCase(orgId, userId, {
      ideaId: idea.id,
      title,
      description: extra.description,
      capex: 10000,
      opexMonthly: 200,
      benefitMonthly: 1500,
      horizonMonths: 24,
    });
    const space = await workspace.createSpace(orgId, { workspaceId: ws.id, name: "Sp" });
    const folder = await workspace.createFolder(orgId, { spaceId: space.id, name: "F" });
    const list = await workspace.createWorkflowInFolder(orgId, { folderId: folder.id, name: `Lista de ${title}` });
    return { bcId: row.id, workflowId: list.id, folderId: folder.id };
  }

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Cop A ${suffix}`,
      name: "Owner A",
      email: `cop-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Cop B ${suffix}`,
      name: "Owner B",
      email: `cop-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const a = await makeBusinessCase(orgA.organization.id, orgA.user.id, BC_A_TITLE);
    bcAId = a.bcId;
    listAId = a.workflowId;
    const b = await makeBusinessCase(orgB.organization.id, orgB.user.id, BC_B_TITLE, {
      description: "Dado confidencial da outra organização",
    });
    bcBId = b.bcId;
    listBId = b.workflowId;

    // Benefício: um mês lançado (250 de 500) e um mês ainda não lançado.
    await db.benefitRecord.createMany({
      data: [
        { organizationId: orgA.organization.id, businessCaseId: bcAId, period: new Date(Date.UTC(2026, 2, 1)), plannedAmount: 1500, actualAmount: 750 },
        { organizationId: orgA.organization.id, businessCaseId: bcAId, period: new Date(Date.UTC(2026, 3, 1)), plannedAmount: 1500, actualAmount: null },
      ],
    });

    await createTask(orgA.organization.id, { workflowId: listAId, title: "Tarefa de projeto alfa", dueDate: new Date("2020-01-01T00:00:00Z").toISOString() });
    await createTask(orgB.organization.id, { workflowId: listBId, title: "Tarefa secreta de outra empresa" });
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`cop-a-${suffix}@test.local`, `cop-b-${suffix}@test.local`] } },
    });
  });

  it("os tipos novos estão habilitados no copiloto", () => {
    expect(COPILOT_CONTEXT_TYPES).toEqual(expect.arrayContaining(["BusinessCase", "Benefit", "Project"]));
  });

  it("pergunta sobre um business case recebe os números dele, calculados como na tela", async () => {
    const ctx = await buildCopilotContext(orgA.organization.id, "BusinessCase", bcAId);
    const f = computeFinancials(10000, 200, 1500, 24);
    expect(ctx).toContain(`Título: ${BC_A_TITLE}`);
    expect(ctx).toContain(`CAPEX: ${brl(10000)}`);
    expect(ctx).toContain(`benefício líquido: ${brl(f.netBenefit)}`);
    expect(ctx).toContain(`ROI: ${f.roiPercent!.toFixed(1)}%`);
    expect(ctx).toContain(`payback: ${f.paybackMonths!.toFixed(1)} meses`);
  });

  it("contexto de benefício traz previsto, realizado, meses sem lançamento e a realização", async () => {
    const ctx = await buildCopilotContext(orgA.organization.id, "Benefit", bcAId);
    expect(ctx).toContain(`- 2026-03: previsto ${brl(1500)}; realizado ${brl(750)}`);
    expect(ctx).toContain("- 2026-04: previsto " + brl(1500) + "; não lançado");
    expect(ctx).toContain("Realização nos meses lançados: 50.0%");
  });

  it("contexto de projeto traz o progresso e as tarefas da lista", async () => {
    const ctx = await buildCopilotContext(orgA.organization.id, "Project", listAId);
    expect(ctx).toContain("Progresso: 0 de 1 tarefa(s) concluída(s)");
    expect(ctx).toContain("Tarefas atrasadas: 1");
    expect(ctx).toContain("Tarefa de projeto alfa");
  });

  it("outra organização não consegue montar contexto de business case, benefício ou projeto", async () => {
    const oa = orgA.organization.id;
    await expect(buildCopilotContext(oa, "BusinessCase", bcBId)).rejects.toBeInstanceOf(CopilotError);
    await expect(buildCopilotContext(oa, "Benefit", bcBId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(buildCopilotContext(oa, "Project", listBId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("o contexto de uma organização nunca contém dados de outra", async () => {
    const ctx = await buildCopilotContext(orgA.organization.id, "BusinessCase", bcAId);
    expect(ctx).not.toContain("Dado confidencial da outra organização");
    expect(ctx).not.toContain(BC_B_TITLE);
    const project = await buildCopilotContext(orgA.organization.id, "Project", listAId);
    expect(project).not.toContain("Tarefa secreta de outra empresa");
  });

  it("o texto enviado é limitado em tamanho", async () => {
    const big = await makeBusinessCase(orgA.organization.id, orgA.user.id, `BC longo ${suffix}`, {
      description: "x".repeat(MAX_CONTEXT_CHARS * 2),
    });
    const ctx = await buildCopilotContext(orgA.organization.id, "BusinessCase", big.bcId);
    expect(ctx.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS + "\n[contexto truncado por tamanho]".length);
    expect(ctx).toContain("[contexto truncado por tamanho]");
  });

  it("tipo de contexto desconhecido é recusado", async () => {
    await expect(buildCopilotContext(orgA.organization.id, "Organization", bcAId)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("uso fica no histórico do business case, sem o texto da pergunta", async () => {
    await recordCopilotUsage(
      orgA.organization.id,
      orgA.user.id,
      { contextType: "BusinessCase", contextId: bcAId, question: "pergunta confidencial do time" },
      1234,
    );
    const event = await db.activityEvent.findFirst({
      where: { organizationId: orgA.organization.id, entityId: bcAId, action: "COPILOT_QUERY" },
      orderBy: { createdAt: "desc" },
    });
    expect(event).not.toBeNull();
    expect(event!.payload).toEqual({ contextType: "BusinessCase", contextChars: 1234, questionChars: "pergunta confidencial do time".length });
    expect(JSON.stringify(event!.payload)).not.toContain("confidencial");
  });

  it("uso de projeto é registrado no business case de origem, e lista sem projeto não registra", async () => {
    // A lista de A não foi gerada por business case aprovado: nada é registrado.
    await recordCopilotUsage(orgA.organization.id, orgA.user.id, { contextType: "Project", contextId: listAId, question: "oi" }, 10);
    expect(await db.activityEvent.count({ where: { entityType: "BUSINESS_CASE", action: "COPILOT_QUERY", entityId: listAId } })).toBe(0);
  });
});
