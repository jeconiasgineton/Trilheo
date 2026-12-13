import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import {
  createBoard,
  createPipeline,
  getPainelData,
  listIdeasByStage,
} from "@/lib/modules/innovation/service";

/**
 * Painel de inovação: números batem com os dados reais e nada vaza entre
 * organizações. Fixtures de ideia, business case e benefício entram direto
 * pelo Prisma para manter o teste focado na agregação.
 */
describe("Painel de inovação (integração)", () => {
  const suffix = Date.now();
  const NOW = new Date("2026-12-13T12:00:00Z");
  const DAY = 86_400_000;

  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let boardA1: string;
  let boardA2: string;
  let boardB: string;

  async function firstStageId(orgId: string, boardId: string): Promise<string> {
    const { columns } = await listIdeasByStage(orgId, boardId);
    return columns[0].stage.id;
  }

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `PainelA ${suffix}`,
      name: "Dona A",
      email: `painel-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `PainelB ${suffix}`,
      name: "Dono B",
      email: `painel-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });

    const orgAId = orgA.organization.id;
    const orgBId = orgB.organization.id;

    const pipeA = await createPipeline(orgAId, { name: "Pipe A" });
    const pipeB = await createPipeline(orgBId, { name: "Pipe B" });
    boardA1 = (await createBoard(orgAId, { name: "Board A1", pipelineId: pipeA.id })).id;
    boardA2 = (await createBoard(orgAId, { name: "Board A2", pipelineId: pipeA.id })).id;
    boardB = (await createBoard(orgBId, { name: "Board B", pipelineId: pipeB.id })).id;

    const stageA1 = await firstStageId(orgAId, boardA1);
    const stageA2 = await firstStageId(orgAId, boardA2);
    const stageB = await firstStageId(orgBId, boardB);

    // Board A1: duas ideias abertas, paradas há 5 e 3 dias.
    const ideaA1 = await db.idea.create({
      data: {
        organizationId: orgAId,
        boardId: boardA1,
        pipelineStageId: stageA1,
        title: "Ideia A1 antiga",
        source: "MANUAL",
        updatedAt: new Date(NOW.getTime() - 5 * DAY),
      },
    });
    await db.idea.create({
      data: {
        organizationId: orgAId,
        boardId: boardA1,
        pipelineStageId: stageA1,
        title: "Ideia A1 recente",
        source: "MANUAL",
        updatedAt: new Date(NOW.getTime() - 3 * DAY),
      },
    });
    // Board A2: uma ideia, que não deve aparecer quando o filtro é A1.
    await db.idea.create({
      data: {
        organizationId: orgAId,
        boardId: boardA2,
        pipelineStageId: stageA2,
        title: "Ideia A2",
        source: "MANUAL",
        updatedAt: NOW,
      },
    });
    // Business case aprovado na ideia A1: capex 10000, opex 500/mês, benefício 2000/mês, 12 meses.
    // Custo 16000, benefício 24000, ROI 50%.
    await db.businessCase.create({
      data: {
        organizationId: orgAId,
        ideaId: ideaA1.id,
        title: "BC A1 aprovado",
        capex: 10000,
        opexMonthly: 500,
        benefitMonthly: 2000,
        horizonMonths: 12,
        status: "APPROVED",
      },
    });
    // Benefícios de A1: jan previsto 1000 realizado 900; fev previsto 1000 sem lançamento.
    const bc = await db.businessCase.findFirstOrThrow({
      where: { organizationId: orgAId, ideaId: ideaA1.id },
    });
    await db.benefitRecord.create({
      data: {
        organizationId: orgAId,
        businessCaseId: bc.id,
        period: new Date(Date.UTC(2026, 0, 1)),
        plannedAmount: 1000,
        actualAmount: 900,
      },
    });
    await db.benefitRecord.create({
      data: {
        organizationId: orgAId,
        businessCaseId: bc.id,
        period: new Date(Date.UTC(2026, 1, 1)),
        plannedAmount: 1000,
        actualAmount: null,
      },
    });

    // Dados de outra organização: só devem aparecer na própria B.
    await db.idea.create({
      data: {
        organizationId: orgBId,
        boardId: boardB,
        pipelineStageId: stageB,
        title: "Ideia B",
        source: "MANUAL",
        updatedAt: NOW,
      },
    });
  });

  afterAll(async () => {
    await db.organization.deleteMany({
      where: { id: { in: [orgA.organization.id, orgB.organization.id] } },
    });
    await db.user.deleteMany({
      where: {
        email: { in: [`painel-a-${suffix}@test.local`, `painel-b-${suffix}@test.local`] },
      },
    });
  });

  it("funil conta as ideias abertas e a média de dias parada", async () => {
    const data = await getPainelData(orgA.organization.id, {}, NOW);
    expect(data.pipeline.total).toBe(3);
    expect(data.pipeline.open).toBe(3);
    // Médias: A1 antiga (5), A1 recente (3), A2 (0) => média 8/3 ≈ 2.7
    expect(data.pipeline.avgDaysParkedOpen).toBe(2.7);
  });

  it("filtro por board restringe o funil e os casos ao board escolhido", async () => {
    const data = await getPainelData(orgA.organization.id, { boardId: boardA1 }, NOW);
    expect(data.pipeline.total).toBe(2);
    expect(data.pipeline.avgDaysParkedOpen).toBe(4);
    expect(data.businessCases.total).toBe(1);

    const otherBoard = await getPainelData(orgA.organization.id, { boardId: boardA2 }, NOW);
    expect(otherBoard.pipeline.total).toBe(1);
    expect(otherBoard.businessCases.total).toBe(0);
    expect(otherBoard.benefits.recordsTotal).toBe(0);
  });

  it("business cases: contagem por situação e ROI médio dos aprovados", async () => {
    const data = await getPainelData(orgA.organization.id, {}, NOW);
    expect(data.businessCases).toMatchObject({ total: 1, approved: 1, inApproval: 0, draft: 0 });
    expect(data.businessCases.avgRoiApproved).toBe(50);
  });

  it("benefícios: previsto, realizado e percentual só dos lançados no período", async () => {
    const data = await getPainelData(
      orgA.organization.id,
      { fromParam: "2026-01", toParam: "2026-02" },
      NOW,
    );
    expect(data.range.keys).toEqual(["2026-01", "2026-02"]);
    expect(data.benefits.planned).toBe(2000);
    expect(data.benefits.realized).toBe(900);
    expect(data.benefits.realizationPercent).toBe(90);
    expect(data.benefits.recordsLaunched).toBe(1);
    expect(data.benefits.months[1]).toEqual({ month: "2026-02", planned: 1000, realized: null });
  });

  it("período inválido cai nos últimos 12 meses em vez de quebrar", async () => {
    const data = await getPainelData(orgA.organization.id, { fromParam: "xx", toParam: "2026-01" }, NOW);
    expect(data.range.to).toBe("2026-12");
    expect(data.range.keys).toHaveLength(12);
  });

  it("board de outra organização não é aceito como filtro", async () => {
    await expect(
      getPainelData(orgA.organization.id, { boardId: boardB }, NOW),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("organização B vê só os próprios dados", async () => {
    const data = await getPainelData(orgB.organization.id, {}, NOW);
    expect(data.pipeline.total).toBe(1);
    expect(data.businessCases.total).toBe(0);
    expect(data.benefits.recordsTotal).toBe(0);
    expect(data.boards.map((b) => b.id)).toEqual([boardB]);
  });

  it("organização A não vê o board da organização B nem suas ideias", async () => {
    const data = await getPainelData(orgA.organization.id, {}, NOW);
    expect(data.boards.map((b) => b.id)).not.toContain(boardB);
    expect(data.pipeline.total).toBe(3);
  });
});
