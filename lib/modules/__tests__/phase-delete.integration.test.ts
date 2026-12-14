import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as wf from "@/lib/modules/workflow/service";
import { canConfirmPhaseDelete } from "@/lib/modules/phase/delete-confirmation";

/** Workflow sem as fases padrão: cada teste monta as próprias etapas. */
async function createEmptyWorkflow(...args: Parameters<typeof wf.createWorkflow>) {
  const created = await wf.createWorkflow(...args);
  await db.pipelinePhase.deleteMany({ where: { pipelineId: created.id } });
  return created;
}

/**
 * Confirmação antes de excluir fase: o resumo mostra o que será afetado, bloqueia
 * quando há itens, e a exclusão continua recusada no servidor nesses casos.
 */
describe("Resumo de exclusão de fase (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let pipelineId: string;
  let boardId: string;
  let emptyStageId: string;
  let ideaId: string;
  let workflowId: string;
  let wfStageId: string;
  let wfEmptyStageId: string;

  const oa = () => orgA.organization.id;
  const ob = () => orgB.organization.id;
  const viewer = { userId: "", role: "GESTOR" as const };

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Fase A ${suffix}`,
      name: "Owner A",
      email: `fase-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Fase B ${suffix}`,
      name: "Owner B",
      email: `fase-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    viewer.userId = orgA.user.id;

    const pipeline = await innovation.createPipeline(oa(), { name: "Pipe" });
    pipelineId = pipeline.id;
    boardId = (await innovation.createBoard(oa(), { name: "Board", pipelineId })).id;
    emptyStageId = (
      await db.pipelinePhase.create({
        data: { organizationId: oa(), pipelineId, name: "Experimentos", order: 99, semantic: "ANALYSIS" },
      })
    ).id;
    ideaId = (await innovation.createIdea(oa(), orgA.user.id, { boardId, title: "Ideia de teste" })).id;

    const wfRow = await createEmptyWorkflow(oa(), viewer, {
      name: "Fluxo de teste",
      identifierUnique: false,
      allowBackward: false,
      allowSkipStages: false,
      allowReopen: false,
    });
    workflowId = wfRow.id;
    wfStageId = (await wf.createStage(oa(), viewer, { workflowId, name: "Triagem" })).id;
    wfEmptyStageId = (await wf.createStage(oa(), viewer, { workflowId, name: "Arquivo" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [oa(), ob()] } } });
    await db.user.deleteMany({
      where: { email: { in: [`fase-a-${suffix}@test.local`, `fase-b-${suffix}@test.local`] } },
    });
  });

  describe("innovation", () => {
    it("fase vazia: resumo não bloqueia e a exclusão é liberada", async () => {
      const summary = await innovation.getStageDeleteSummary(oa(), emptyStageId);
      expect(summary.phaseName).toBe("Experimentos");
      expect(summary.blockedReason).toBeNull();
      expect(summary.itemCount).toBe(0);
      expect(canConfirmPhaseDelete(summary, "Experimentos")).toBe(true);
    });

    it("fase com ideia: o resumo mostra a contagem sem bloquear, e exige destino para excluir", async () => {
      await innovation.moveIdea(oa(), ideaId, { ideaId, targetStageId: emptyStageId }, orgA.user.id);
      const summary = await innovation.getStageDeleteSummary(oa(), emptyStageId);
      expect(summary.blockedReason).toBeNull();
      expect(summary.itemCount).toBe(1);
      await expect(innovation.deleteStage(oa(), emptyStageId)).rejects.toMatchObject({
        code: "STAGE_HAS_IDEAS",
      });
      expect(await db.pipelinePhase.findUnique({ where: { id: emptyStageId } })).not.toBeNull();
    });

    it("excluir com destino move a ideia para a fase escolhida e remove a fase", async () => {
      const other = (await db.pipelinePhase.findFirstOrThrow({
        where: { pipelineId, id: { not: emptyStageId }, isFinal: false },
      })).id;
      await innovation.deleteStage(oa(), emptyStageId, other);
      expect(await db.pipelinePhase.findUnique({ where: { id: emptyStageId } })).toBeNull();
      const idea = await db.idea.findUniqueOrThrow({ where: { id: ideaId } });
      expect(idea.pipelineStageId).toBe(other);
    });

    it("destino em outro pipeline é recusado e nada é movido", async () => {
      const otherPipeline = await innovation.createPipeline(oa(), { name: "Outro pipe" });
      const foreign = (await db.pipelinePhase.findFirstOrThrow({ where: { pipelineId: otherPipeline.id } })).id;
      const current = (await db.idea.findUniqueOrThrow({ where: { id: ideaId } })).pipelineStageId;
      await expect(innovation.deleteStage(oa(), current, foreign)).rejects.toThrow();
      expect((await db.idea.findUniqueOrThrow({ where: { id: ideaId } })).pipelineStageId).toBe(current);
    });

    it("a última fase do pipeline não pode ser excluída", async () => {
      const solo = await innovation.createPipeline(oa(), { name: "Solo" });
      const stages = await db.pipelinePhase.findMany({ where: { pipelineId: solo.id }, orderBy: { order: "asc" } });
      const onlyStage = stages[0].id;
      for (const extra of stages.slice(1)) {
        await innovation.deleteStage(oa(), extra.id);
      }
      const summary = await innovation.getStageDeleteSummary(oa(), onlyStage);
      expect(summary.blockedReason).toContain("última fase");
      await expect(innovation.deleteStage(oa(), onlyStage)).rejects.toMatchObject({ code: "LAST_STAGE" });
    });

    it("isolamento: outra organização não vê o resumo da fase", async () => {
      const stage = await db.pipelinePhase.findFirstOrThrow({ where: { pipelineId } });
      await expect(innovation.getStageDeleteSummary(ob(), stage.id)).rejects.toThrow();
    });
  });

  describe("workflow", () => {
    it("etapa vazia: resumo não bloqueia e informa que não há casos", async () => {
      const summary = await wf.getStageDeleteSummary(oa(), viewer, wfEmptyStageId);
      expect(summary.phaseName).toBe("Arquivo");
      expect(summary.blockedReason).toBeNull();
      expect(summary.consequences).toContain("Nenhum caso está nesta etapa.");
      expect(canConfirmPhaseDelete(summary, "Arquivo")).toBe(true);
    });

    it("etapa com caso: resumo bloqueia com a contagem, e o servidor recusa a exclusão", async () => {
      await db.task.create({
        data: { organizationId: oa(), workflowId, phaseId: wfStageId, createdById: orgA.user.id, title: "Caso", status: "todo", identifier: "CASO-1" },
      });
      const summary = await wf.getStageDeleteSummary(oa(), viewer, wfStageId);
      expect(summary.blockedReason).toContain("casos ou histórico");
      expect(summary.itemCount).toBe(1);
      expect(canConfirmPhaseDelete(summary, "Triagem")).toBe(false);
      await expect(wf.deleteStage(oa(), viewer, wfStageId)).rejects.toMatchObject({ code: "HAS_CASES" });
    });

    it("isolamento: outra organização não vê o resumo da etapa", async () => {
      await expect(wf.getStageDeleteSummary(ob(), viewer, wfStageId)).rejects.toThrow();
    });
  });
});
