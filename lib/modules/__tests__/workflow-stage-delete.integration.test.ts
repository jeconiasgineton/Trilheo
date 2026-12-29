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
 * Exclusão de etapas de workflow: a configuração informa a contagem de casos e o motivo
 * de bloqueio, e o servidor recusa a exclusão pela mesma regra (stageDeleteBlockReason).
 */
describe("Exclusão de etapas de workflow (integração)", () => {
  const suffix = Date.now();
  const email = `wf-stage-delete-${suffix}@test.local`;
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  const viewer = { userId: "", role: "GESTOR" as const };
  const orgId = () => org.organization.id;

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `WF Exclusao ${suffix}`,
      name: "Owner",
      email,
      password: "senhaSegura123",
    });
    viewer.userId = org.user.id;
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId() } });
    await db.user.deleteMany({ where: { email } });
  });

  async function newWorkflowWithStages(name: string, stageNames: string[]) {
    const created = await createEmptyWorkflow(orgId(), viewer, {
      name,
      identifierUnique: false,
      allowBackward: false,
      allowSkipStages: false,
      allowReopen: false,
    });
    for (const stageName of stageNames) {
      await wf.createStage(orgId(), viewer, { workflowId: created.id, name: stageName });
    }
    return created.id;
  }

  it("etapa sem casos nem histórico vem sem bloqueio e sem casos na configuração", async () => {
    const workflowId = await newWorkflowWithStages("Fluxo livre", ["Entrada", "Saida"]);
    const config = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    expect(config.workflow.stages).toHaveLength(2);
    for (const stage of config.workflow.stages) {
      expect(stage.itemCount).toBe(0);
      expect(stage.blockedReason).toBeNull();
    }
  });

  it("etapa com caso aberto fica bloqueada e a exclusão é recusada", async () => {
    const workflowId = await newWorkflowWithStages("Fluxo com caso", ["Triagem", "Conclusao"]);
    const config = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const [triagem] = config.workflow.stages;
    await db.task.create({
      data: { organizationId: orgId(), workflowId, phaseId: triagem.id, identifier: `CASO-${suffix}`, title: `CASO-${suffix}`, status: "todo" },
    });

    const after = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const withCase = after.workflow.stages.find((s) => s.id === triagem.id);
    expect(withCase?.itemCount).toBe(1);
    expect(withCase?.blockedReason).toBe("Esta etapa já tem casos ou histórico. Não pode ser excluída.");
    await expect(wf.deleteStage(orgId(), viewer, triagem.id)).rejects.toThrow(/casos ou histórico/);
  });

  it("etapa usada por automação fica bloqueada", async () => {
    const workflowId = await newWorkflowWithStages("Fluxo automacao", ["Origem", "Destino"]);
    const config = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const destino = config.workflow.stages[1];
    await db.workflowAutomation.create({
      data: {
        organizationId: orgId(),
        workflowId,
        name: "Enviar para destino",
        triggerType: "CASE_IDLE",
        triggerConfig: {},
        actionType: "MOVE_CASE",
        actionConfig: { targetStageId: destino.id },
      },
    });

    const after = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const blocked = after.workflow.stages.find((s) => s.id === destino.id);
    expect(blocked?.blockedReason).toBe("Uma automação usa esta etapa. Remova ou ajuste a automação antes.");
    await expect(wf.deleteStage(orgId(), viewer, destino.id)).rejects.toThrow(/automação/);
  });

  it("a última etapa do workflow não pode ser excluída", async () => {
    const workflowId = await newWorkflowWithStages("Fluxo unico", ["Unica"]);
    const config = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const [unica] = config.workflow.stages;
    expect(unica.blockedReason).toBe("A última etapa não pode ser excluída.");
    await expect(wf.deleteStage(orgId(), viewer, unica.id)).rejects.toThrow(/última etapa/);
  });

  it("etapa livre, com outra etapa no fluxo, pode ser excluída", async () => {
    const workflowId = await newWorkflowWithStages("Fluxo excluivel", ["Rascunho", "Final"]);
    const config = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    const [rascunho] = config.workflow.stages;
    await wf.deleteStage(orgId(), viewer, rascunho.id);
    const after = await wf.getWorkflowConfig(orgId(), viewer, workflowId);
    expect(after.workflow.stages.map((s) => s.name)).toEqual(["Final"]);
  });
});
