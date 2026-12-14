import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { listActivityForIdea } from "@/lib/modules/activity/service";
import * as workspace from "@/lib/modules/workspace/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as bc from "@/lib/modules/business-case/service";
import { createTask, moveTask } from "@/lib/modules/task/service";
import { closeProject, getProjectClosure, listRetrospectives, ProjectError } from "@/lib/modules/knowledge/service";
import { can } from "@/lib/modules/permissions";

/**
 * Fase 6 (encerramento de projeto): só projeto concluído; uma vez só; registro
 * aparece no business case de origem (timeline); busca respeita o tenant.
 */
describe("Encerramento de projeto e conhecimento (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let ideaId: string;
  let bcId: string;
  let projectListId: string;
  let taskId: string;
  let plainListId: string;
  let boardId: string;

  const closeInput = (workflowId: string, extra: Record<string, unknown> = {}) => ({
    workflowId,
    outcome: "ATINGIDO" as const,
    problemType: "Processo manual",
    whatWorked: "Automação das aprovações reduziu o tempo.",
    whatDidnt: "Treinamento chegou tarde para o time.",
    replicate: "Usar o mesmo modelo de aprovação em compras.",
    ...extra,
  });

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Know A ${suffix}`,
      name: "Owner A",
      email: `know-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Know B ${suffix}`,
      name: "Owner B",
      email: `know-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const oa = orgA.organization.id;

    const ws = await workspace.createWorkspace(oa, { name: "WS" });
    const space = await workspace.createSpace(oa, { workspaceId: ws.id, name: "Sp" });
    const folder = await workspace.createFolder(oa, { spaceId: space.id, name: "F" });
    const pipeline = await innovation.createPipeline(oa, { name: "P" });
    boardId = (await innovation.createBoard(oa, { name: "Board K", pipelineId: pipeline.id })).id;
    ideaId = (await innovation.createIdea(oa, orgA.user.id, { boardId, title: "Ideia conhecimento" })).id;

    const caseRow = await bc.createBusinessCase(oa, orgA.user.id, {
      ideaId,
      title: "BC projeto encerrável",
      capex: 1000,
      opexMonthly: 0,
      benefitMonthly: 500,
      horizonMonths: 12,
    });
    bcId = caseRow.id;
    await bc.submitBusinessCase(oa, bcId, orgA.user.id);
    await bc.approveAsGestor(oa, bcId, orgA.user.id, { id: bcId });
    const { workflow } = await bc.approveAsAdmin(oa, bcId, orgA.user.id, { id: bcId, targetFolderId: folder.id });
    projectListId = workflow.id;

    taskId = (await createTask(oa, { workflowId: projectListId, title: "Entrega única" })).id;

    // Lista comum, sem business case: não é projeto.
    plainListId = (await workspace.createWorkflowInFolder(oa, { folderId: folder.id, name: "Lista comum" })).id;
  }, 30000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`know-a-${suffix}@test.local`, `know-b-${suffix}@test.local`] } },
    });
  });

  it("projeto com tarefa pendente não pode ser encerrado", async () => {
    const oa = orgA.organization.id;
    const status = await getProjectClosure(oa, projectListId);
    expect(status).toMatchObject({ isProject: true, concluded: false, total: 1, done: 0 });
    await expect(closeProject(oa, orgA.user.id, closeInput(projectListId))).rejects.toMatchObject({
      code: "NOT_CONCLUDED",
    });
    expect(await db.projectRetrospective.count({ where: { workflowId: projectListId } })).toBe(0);
  });

  it("lista que não é projeto não pode ser encerrada", async () => {
    const oa = orgA.organization.id;
    expect(await getProjectClosure(oa, plainListId)).toMatchObject({ isProject: false });
    await expect(closeProject(oa, orgA.user.id, closeInput(plainListId))).rejects.toMatchObject({
      code: "NOT_A_PROJECT",
    });
  });

  it("com tudo concluído, encerra uma vez e registra o evento no business case de origem", async () => {
    const oa = orgA.organization.id;
    await moveTask(oa, taskId, "done");

    const retro = await closeProject(oa, orgA.user.id, closeInput(projectListId));
    expect(retro).toMatchObject({ outcome: "ATINGIDO", workflowId: projectListId, businessCaseId: bcId });

    const timeline = await listActivityForIdea(oa, ideaId);
    const closed = timeline.find((e) => e.action === "PROJECT_CLOSED");
    expect(closed).toBeDefined();
    expect(closed?.payload).toMatchObject({ outcome: "ATINGIDO" });
    expect(closed?.actorName).toBe("Owner A");
    expect(closed?.entityTitle).toBe("BC projeto encerrável");
  });

  it("um projeto não tem dois encerramentos", async () => {
    const oa = orgA.organization.id;
    await expect(closeProject(oa, orgA.user.id, closeInput(projectListId))).rejects.toMatchObject({
      code: "ALREADY_CLOSED",
    });
    expect(await db.projectRetrospective.count({ where: { workflowId: projectListId } })).toBe(1);
    expect(await db.activityEvent.count({ where: { entityId: bcId, action: "PROJECT_CLOSED" } })).toBe(1);
  });

  it("encerramento com resultado inválido ou texto vazio é recusado pela validação", async () => {
    const { closeProjectSchema } = await import("@/lib/modules/knowledge/schemas");
    expect(closeProjectSchema.safeParse(closeInput(plainListId, { outcome: "TALVEZ" })).success).toBe(false);
    expect(closeProjectSchema.safeParse(closeInput(plainListId, { whatWorked: "  " })).success).toBe(false);
  });

  it("busca por texto e por tipo de problema encontra o encerramento; outra organização não vê", async () => {
    const oa = orgA.organization.id;
    const ob = orgB.organization.id;

    const byText = await listRetrospectives(oa, { q: "AUTOMAÇÃO" });
    expect(byText.map((r) => r.businessCase.title)).toContain("BC projeto encerrável");

    const byType = await listRetrospectives(oa, { problemType: "Processo manual" });
    expect(byType).toHaveLength(1);
    expect(await listRetrospectives(oa, { problemType: "Outro tipo" })).toHaveLength(0);

    const byBoard = await listRetrospectives(oa, { boardId });
    expect(byBoard).toHaveLength(1);

    expect(await listRetrospectives(ob, {})).toEqual([]);
    expect(await listRetrospectives(ob, { q: "automação" })).toEqual([]);
  });

  it("projeto de outra organização não é encerrado nem visto", async () => {
    await expect(getProjectClosure(orgB.organization.id, projectListId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      closeProject(orgB.organization.id, orgB.user.id, closeInput(projectListId)),
    ).rejects.toBeInstanceOf(ProjectError);
  });

  it("encerrar projeto exige GESTOR ou superior", () => {
    expect(can("LIDER", "project:close")).toBe(false);
    expect(can("GESTOR", "project:close")).toBe(true);
  });
});
