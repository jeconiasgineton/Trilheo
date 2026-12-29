import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { listWorkflows } from "@/lib/modules/workflow/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as bc from "@/lib/modules/business-case/service";
import { createTask } from "@/lib/modules/task/service";
import { can, type Role } from "@/lib/modules/permissions";

const ALL_ROLES: Role[] = ["OWNER", "ADMIN", "GESTOR", "LIDER", "MEMBRO", "CONVIDADO"];
import { SEARCH_POLICY, SEARCH_TYPES, searchOrganization } from "@/lib/modules/search/service";

/**
 * Fase 8 (busca global): acha parte do título em todos os tipos; respeita a
 * permissão de cada tipo; nunca mostra dado de outra organização.
 */
describe("Busca global (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let taskAId: string;
  let taskBId: string;
  let ideaAId: string;
  let bcAId: string;

  const slugA = `busca-a-${suffix}`;

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Busca A ${suffix}`,
      name: "Owner A",
      email: `busca-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Busca B ${suffix}`,
      name: "Owner B",
      email: `busca-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const oa = orgA.organization.id;
    const ob = orgB.organization.id;

    const wsA = await workspace.createWorkspace(oa, { name: "WS" });
    const spA = await workspace.createSpace(oa, { workspaceId: wsA.id, name: "Sp" });
    const fdA = await workspace.createFolder(oa, { spaceId: spA.id, name: "F" });
    const listA = await workspace.createWorkflowInFolder(oa, { folderId: fdA.id, name: "Lista alfa" });
    taskAId = (await createTask(oa, { workflowId: listA.id, title: "Relatório alfa trimestral" })).id;

    const pipeline = await innovation.createPipeline(oa, { name: "P" });
    const boardA = await innovation.createBoard(oa, { name: "Board busca", pipelineId: pipeline.id });
    ideaAId = (await innovation.createIdea(oa, orgA.user.id, { boardId: boardA.id, title: "Ideia alfa de processo" })).id;

    const caseA = await bc.createBusinessCase(oa, orgA.user.id, {
      ideaId: ideaAId,
      title: "BC alfa de compras",
      capex: 1000,
      opexMonthly: 0,
      benefitMonthly: 300,
      horizonMonths: 12,
    });
    bcAId = caseA.id;

    // Encerramento: lista própria ligada ao business case.
    const listRetro = await workspace.createWorkflowInFolder(oa, { folderId: fdA.id, name: "Retro alfa" });
    await db.projectRetrospective.create({
      data: {
        organizationId: oa,
        workflowId: listRetro.id,
        businessCaseId: bcAId,
        outcome: "PARCIAL",
        whatWorked: "Checklist de entrega",
        whatDidnt: "Prazo apertado",
        replicate: "Revisão semanal",
      },
    });

    // Organização B: dados com a mesma palavra, que não podem aparecer para A.
    const wsB = await workspace.createWorkspace(ob, { name: "WS B" });
    const spB = await workspace.createSpace(ob, { workspaceId: wsB.id, name: "Sp B" });
    const fdB = await workspace.createFolder(ob, { spaceId: spB.id, name: "F B" });
    const listB = await workspace.createWorkflowInFolder(ob, { folderId: fdB.id, name: "Lista B" });
    taskBId = (await createTask(ob, { workflowId: listB.id, title: "Relatório alfa da outra empresa" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`busca-a-${suffix}@test.local`, `busca-b-${suffix}@test.local`] } },
    });
  });

  const search = (query: string, extra: Partial<Parameters<typeof searchOrganization>[0]> = {}) =>
    searchOrganization({ organizationId: orgA.organization.id, orgSlug: slugA, userId: orgA.user.id, role: "OWNER", query, ...extra });

  it("acha parte do título em todos os tipos", async () => {
    const groups = await search("alfa");
    const types = groups.map((g) => g.type);
    expect(types).toEqual(["TASK", "IDEA", "BUSINESS_CASE", "RETROSPECTIVE"]);
    expect(groups.find((g) => g.type === "TASK")!.items.map((i) => i.title)).toContain("Relatório alfa trimestral");
    expect(groups.find((g) => g.type === "IDEA")!.items[0].title).toBe("Ideia alfa de processo");
  });

  it("busca parcial sem diferenciar maiúsculas", async () => {
    const groups = await search("RELATÓRIO");
    expect(groups.find((g) => g.type === "TASK")!.items.map((i) => i.title)).toContain("Relatório alfa trimestral");
  });

  it("todos os termos precisam aparecer (E lógico)", async () => {
    expect(await search("alfa trimestral")).toHaveLength(1);
    expect(await search("alfa inexistente")).toEqual([]);
  });

  it("consulta curta não busca", async () => {
    expect(await search("a")).toEqual([]);
    expect(await search("")).toEqual([]);
  });

  it("nunca mostra dado de outra organização", async () => {
    const groups = await search("alfa");
    const ids = groups.flatMap((g) => g.items.map((i) => i.id));
    expect(ids).not.toContain(taskBId);
    expect(await search("outra empresa")).toEqual([]);

    const fromB = await searchOrganization({
      organizationId: orgB.organization.id,
      orgSlug: "outra",
      userId: orgB.user.id,
      role: "OWNER",
      query: "alfa",
    });
    const idsB = fromB.flatMap((g) => g.items.map((i) => i.id));
    expect(idsB).toEqual([taskBId]);
    expect(idsB).not.toContain(taskAId);
  });

  it("links apontam para a organização e a tela do item", async () => {
    const groups = await search("alfa");
    const task = groups.find((g) => g.type === "TASK")!.items[0];
    expect(task.href.startsWith(`/${slugA}/workflows/`)).toBe(true);
    expect(task.href).toContain("/task/");
    const idea = groups.find((g) => g.type === "IDEA")!.items[0];
    expect(idea.href).toBe(`/${slugA}/innovation/${(await db.idea.findUniqueOrThrow({ where: { id: ideaAId } })).boardId}/idea/${ideaAId}`);
    const retro = groups.find((g) => g.type === "RETROSPECTIVE")!.items[0];
    expect(retro.href).toBe(`/${slugA}/knowledge`);
  });

  it("tipo sem permissão não aparece no resultado", async () => {
    const groups = await search("alfa", { canSee: (t) => t !== "BUSINESS_CASE" });
    expect(groups.map((g) => g.type)).not.toContain("BUSINESS_CASE");
    expect(groups.map((g) => g.type)).toContain("TASK");
  });

  it("o resultado por papel segue a política de cada tipo", async () => {
    for (const role of ALL_ROLES) {
      const groups = await search("alfa", { role });
      // Tarefas e retrospectivas também dependem de ver algum workflow (não só do papel).
      const seesWorkflows = (await listWorkflows(orgA.organization.id, { userId: orgA.user.id, role })).length > 0;
      const expected = SEARCH_TYPES.filter(
        (t) => can(role, SEARCH_POLICY[t]) && (seesWorkflows || !["TASK", "RETROSPECTIVE"].includes(t)),
      );
      expect(groups.map((g) => g.type)).toEqual(expected);
    }
  });
});
