import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as wf from "@/lib/modules/workflow/service";
import { withWorkspaceAccess } from "./helpers/workspace-access";

// Workflows criados aqui ficam no workspace com acesso dos membros da organização.
const wfAccess = { createWorkflow: withWorkspaceAccess(wf.createWorkflow) };

/** Workflow sem as fases padrão: cada teste monta as próprias etapas. */
async function createEmptyWorkflow(...args: Parameters<typeof wf.createWorkflow>) {
  const created = await wfAccess.createWorkflow(...args);
  await db.pipelinePhase.deleteMany({ where: { pipelineId: created.id } });
  return created;
}

/**
 * F5: etapas de workflow são fases (PipelinePhase) do pipeline WORKFLOW de mesmo id.
 * Fases de outros tipos (tarefas) não podem ser tratadas como etapas de workflow.
 */
describe("Workflows usam PipelinePhase (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let workflowId: string;
  let stageId: string;
  let taskPhaseId: string;
  const oa = () => orgA.organization.id;
  const ob = () => orgB.organization.id;
  const viewerA = { userId: "", role: "GESTOR" as const };

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `WF Fases A ${suffix}`,
      name: "Owner A",
      email: `wf-fases-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `WF Fases B ${suffix}`,
      name: "Owner B",
      email: `wf-fases-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    viewerA.userId = orgA.user.id;

    const row = await createEmptyWorkflow(oa(), viewerA, {
      name: "Fluxo",
      identifierUnique: false,
      allowBackward: false,
      allowSkipStages: false,
      allowReopen: false,
    });
    workflowId = row.id;

    // Fase de tarefas em outro pipeline da mesma organização.
    const taskPipeline = await db.pipeline.create({
      data: { organizationId: oa(), kind: "TASK", name: "Lista" },
    });
    taskPhaseId = (
      await db.pipelinePhase.create({
        data: { organizationId: oa(), pipelineId: taskPipeline.id, name: "A Fazer", order: 0, semantic: "todo" },
      })
    ).id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [oa(), ob()] } } });
    await db.user.deleteMany({
      where: { email: { in: [`wf-fases-a-${suffix}@test.local`, `wf-fases-b-${suffix}@test.local`] } },
    });
  });

  it("criar workflow cria o pipeline WORKFLOW de mesmo id", async () => {
    const pipeline = await db.pipeline.findUniqueOrThrow({ where: { id: workflowId } });
    expect(pipeline.kind).toBe("WORKFLOW");
    expect(pipeline.organizationId).toBe(oa());
  });

  it("criar etapa grava uma fase do pipeline do workflow", async () => {
    const stage = await wf.createStage(oa(), viewerA, { workflowId, name: "Portaria" });
    stageId = stage.id;
    const phase = await db.pipelinePhase.findUniqueOrThrow({ where: { id: stageId } });
    expect(phase.pipelineId).toBe(workflowId);
    expect(phase.semantic).toBe("custom");
    expect(phase.order).toBe(0);
  });

  it("a configuração lista as etapas do workflow em ordem", async () => {
    await wf.createStage(oa(), viewerA, { workflowId, name: "Doca" });
    const config = await wf.getWorkflowConfig(oa(), viewerA, workflowId);
    expect(config.workflow.stages.map((s) => s.name)).toEqual(["Portaria", "Doca"]);
  });

  it("não exclui fase de tarefas como se fosse etapa de workflow", async () => {
    await expect(wf.deleteStage(oa(), viewerA, taskPhaseId)).rejects.toThrow();
    expect(await db.pipelinePhase.findUnique({ where: { id: taskPhaseId } })).not.toBeNull();
  });

  it("outra organização não acessa a etapa", async () => {
    const viewerB = { userId: orgB.user.id, role: "GESTOR" as const };
    await expect(wf.deleteStage(ob(), viewerB, stageId)).rejects.toThrow();
    expect(await db.pipelinePhase.findUnique({ where: { id: stageId } })).not.toBeNull();
  });

  it("renomear o workflow renomeia o pipeline", async () => {
    await wf.updateWorkflow(oa(), viewerA, { id: workflowId, name: "Fluxo novo" });
    const pipeline = await db.pipeline.findUniqueOrThrow({ where: { id: workflowId } });
    expect(pipeline.name).toBe("Fluxo novo");
  });

  it("excluir workflow sem casos remove também o pipeline e as etapas", async () => {
    const stage = await db.pipelinePhase.findUniqueOrThrow({ where: { id: stageId } });
    expect(stage.pipelineId).toBe(workflowId);
    await wf.deleteWorkflow(oa(), viewerA, workflowId);
    expect(await db.pipeline.findUnique({ where: { id: workflowId } })).toBeNull();
    expect(await db.pipelinePhase.findUnique({ where: { id: stageId } })).toBeNull();
  });
});
