import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { listActivityForIdea } from "@/lib/modules/activity/service";
import * as workspace from "@/lib/modules/workspace/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as bc from "@/lib/modules/business-case/service";

/**
 * Fase 4 (log de atividade): cada ação relevante gera exatamente um evento,
 * na mesma transação; ação que falha não deixa evento; a linha do tempo
 * respeita o tenant.
 */
describe("Log de atividade dos objetos de inovação (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let approverA: { id: string; name: string };
  let boardA: string;
  let ideaA: string;
  let folderA: string;
  let stageIds: Record<string, string>;

  const countEvents = (organizationId: string, entityId: string) =>
    db.activityEvent.count({ where: { organizationId, entityId } });

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Ativ A ${suffix}`,
      name: "Ana Owner",
      email: `ativ-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Ativ B ${suffix}`,
      name: "Bia Owner",
      email: `ativ-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    approverA = { id: orgA.user.id, name: "Ana Owner" };

    const ws = await workspace.createWorkspace(orgA.organization.id, { name: "WS" });
    const space = await workspace.createSpace(orgA.organization.id, { workspaceId: ws.id, name: "Sp" });
    folderA = (await workspace.createFolder(orgA.organization.id, { spaceId: space.id, name: "F" })).id;

    const pipeline = await innovation.createPipeline(orgA.organization.id, { name: "Pipe" });
    boardA = (await innovation.createBoard(orgA.organization.id, { name: "Board A", pipelineId: pipeline.id })).id;
    const { columns } = await innovation.listIdeasByStage(orgA.organization.id, boardA);
    stageIds = Object.fromEntries(columns.map((c) => [c.stage.stageType, c.stage.id]));

    ideaA = (
      await innovation.createIdea(orgA.organization.id, orgA.user.id, { boardId: boardA, title: "Ideia A" })
    ).id;
  }, 30000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`ativ-a-${suffix}@test.local`, `ativ-b-${suffix}@test.local`] } },
    });
  });

  it("criar ideia gera exatamente um evento CREATED com o autor", async () => {
    const events = await db.activityEvent.findMany({
      where: { organizationId: orgA.organization.id, entityType: "IDEA", entityId: ideaA },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "CREATED", actorId: orgA.user.id });
  });

  it("editar ideia gera um UPDATED; edição que falha não gera evento", async () => {
    const before = await countEvents(orgA.organization.id, ideaA);
    await innovation.updateIdea(orgA.organization.id, ideaA, { id: ideaA, title: "Ideia A editada" }, orgA.user.id);
    expect(await countEvents(orgA.organization.id, ideaA)).toBe(before + 1);

    // Ideia de outra organização: NOT_FOUND e nenhum evento.
    const otherIdea = await innovation.createIdea(orgA.organization.id, orgA.user.id, { boardId: boardA, title: "X" });
    await expect(
      innovation.updateIdea(orgB.organization.id, otherIdea.id, { id: otherIdea.id, title: "hack" }, orgB.user.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await countEvents(orgA.organization.id, otherIdea.id)).toBe(1);
  });

  it("mover para etapa de aprovação registra STAGE_CHANGED; movimento recusado não registra", async () => {
    const before = await countEvents(orgA.organization.id, ideaA);

    // Mover para estágio final sem aprovação é recusado: nenhum evento.
    await expect(
      innovation.moveIdea(orgA.organization.id, ideaA, { ideaId: ideaA, targetStageId: stageIds.APPROVED, approve: false }, orgA.user.id),
    ).rejects.toMatchObject({ code: "APPROVE_REQUIRED" });
    expect(await countEvents(orgA.organization.id, ideaA)).toBe(before);

    await innovation.moveIdea(
      orgA.organization.id,
      ideaA,
      { ideaId: ideaA, targetStageId: stageIds.APPROVED, approve: true },
      orgA.user.id,
    );
    const last = await db.activityEvent.findFirst({
      where: { organizationId: orgA.organization.id, entityId: ideaA, action: "STAGE_CHANGED" },
      orderBy: { createdAt: "desc" },
    });
    expect(last?.payload).toMatchObject({ stageType: "APPROVED" });
    expect(await countEvents(orgA.organization.id, ideaA)).toBe(before + 1);
  });

  it("mover para o mesmo estágio não gera evento", async () => {
    const before = await countEvents(orgA.organization.id, ideaA);
    await innovation.moveIdea(
      orgA.organization.id,
      ideaA,
      { ideaId: ideaA, targetStageId: stageIds.APPROVED, approve: true },
      orgA.user.id,
    );
    expect(await countEvents(orgA.organization.id, ideaA)).toBe(before);
  });

  it("fluxo de business case: cada transição gera um evento com o ator certo", async () => {
    const created = await bc.createBusinessCase(orgA.organization.id, orgA.user.id, {
      ideaId: ideaA,
      title: "BC fluxo",
      capex: 10000,
      opexMonthly: 500,
      benefitMonthly: 2000,
      horizonMonths: 12,
    });
    const bcId = created.id;
    await bc.updateBusinessCase(orgA.organization.id, bcId, { id: bcId, capex: 12000 }, orgA.user.id);
    await bc.submitBusinessCase(orgA.organization.id, bcId, orgA.user.id);
    await bc.approveAsGestor(orgA.organization.id, bcId, approverA.id, { id: bcId, comment: "ok" });
    await bc.approveAsAdmin(orgA.organization.id, bcId, approverA.id, { id: bcId, targetFolderId: folderA });

    const events = await db.activityEvent.findMany({
      where: { organizationId: orgA.organization.id, entityType: "BUSINESS_CASE", entityId: bcId },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((e) => e.action)).toEqual([
      "CREATED",
      "UPDATED",
      "SUBMITTED",
      "APPROVED_GESTOR",
      "APPROVED_ADMIN",
    ]);
    expect(events.at(-1)).toMatchObject({ actorId: approverA.id });
  });

  it("aprovação que falha (status errado) não gera evento", async () => {
    const created = await bc.createBusinessCase(orgA.organization.id, orgA.user.id, {
      ideaId: ideaA,
      title: "BC rascunho",
      capex: 1,
      opexMonthly: 0,
      benefitMonthly: 1,
      horizonMonths: 1,
    });
    await expect(
      bc.approveAsGestor(orgA.organization.id, created.id, approverA.id, { id: created.id }),
    ).rejects.toThrow();
    expect(await countEvents(orgA.organization.id, created.id)).toBe(1); // só o CREATED
  });

  it("reprovação e registro de benefício geram eventos", async () => {
    const created = await bc.createBusinessCase(orgA.organization.id, orgA.user.id, {
      ideaId: ideaA,
      title: "BC reprovado",
      capex: 1,
      opexMonthly: 0,
      benefitMonthly: 1000,
      horizonMonths: 1,
    });
    await bc.submitBusinessCase(orgA.organization.id, created.id, orgA.user.id);
    await bc.rejectBusinessCase(orgA.organization.id, created.id, approverA.id, { id: created.id, reason: "Sem retorno" });
    const rejected = await db.activityEvent.findFirst({
      where: { organizationId: orgA.organization.id, entityId: created.id, action: "REJECTED" },
    });
    expect(rejected).toMatchObject({ actorId: approverA.id, payload: { reason: "Sem retorno" } });

    const approved = await bc.createBusinessCase(orgA.organization.id, orgA.user.id, {
      ideaId: ideaA,
      title: "BC benefício",
      capex: 1,
      opexMonthly: 0,
      benefitMonthly: 1000,
      horizonMonths: 1,
    });
    await bc.submitBusinessCase(orgA.organization.id, approved.id, orgA.user.id);
    await bc.approveAsGestor(orgA.organization.id, approved.id, approverA.id, { id: approved.id });
    await bc.approveAsAdmin(orgA.organization.id, approved.id, approverA.id, { id: approved.id, targetFolderId: folderA });
    await bc.recordBenefit(orgA.organization.id, approverA.id, {
      businessCaseId: approved.id,
      period: "2026-03-01",
      actualAmount: 900,
    } as never);
    const benefit = await db.activityEvent.findFirst({
      where: { organizationId: orgA.organization.id, entityId: approved.id, action: "BENEFIT_RECORDED" },
    });
    expect(benefit?.payload).toMatchObject({ period: "2026-03", actual: 900 });
  });

  it("linha do tempo da ideia traz eventos da ideia e dos seus business cases, com nome do ator", async () => {
    const timeline = await listActivityForIdea(orgA.organization.id, ideaA);
    expect(timeline.some((e) => e.entityType === "IDEA" && e.action === "CREATED")).toBe(true);
    const approval = timeline.find((e) => e.action === "APPROVED_ADMIN" && e.entityTitle === "BC fluxo");
    expect(approval).toBeDefined();
    expect(approval?.actorName).toBe("Ana Owner");
    // A linha do tempo vem do mais recente para o mais antigo.
    const times = timeline.map((e) => e.createdAt.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("linha do tempo não vaza entre organizações", async () => {
    expect(await listActivityForIdea(orgB.organization.id, ideaA)).toEqual([]);
    const ideaB = await innovation.createIdea(orgB.organization.id, orgB.user.id, {
      boardId: (await innovation.createBoard(orgB.organization.id, {
        name: "Board B",
        pipelineId: (await innovation.createPipeline(orgB.organization.id, { name: "PB" })).id,
      })).id,
      title: "Ideia B",
    });
    const timelineA = await listActivityForIdea(orgA.organization.id, ideaA);
    expect(timelineA.every((e) => e.entityId !== ideaB.id)).toBe(true);
  });
});
