import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { createTask, moveTask, updateTask } from "@/lib/modules/task/service";
import { createTaskPhase, deleteTaskPhase, getTaskPipelineForList } from "@/lib/modules/phase/service";

/**
 * Tarefas guiadas pela fase (F3): a fase é a fonte de verdade, o status espelha
 * a fase, e só a fase de conclusão dispara recorrência e webhook.
 */
describe("Tarefas guiadas pela fase (integração)", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let otherOrg: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let workflowId: string;
  let otherListId: string;
  let phases: Awaited<ReturnType<typeof getTaskPipelineForList>>["phases"];
  let custom: string;
  const oa = () => org.organization.id;
  const byS = (s: string) => phases.find((p) => p.semantic === s)!.id;

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Flow A ${suffix}`,
      name: "Owner",
      email: `flow-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    otherOrg = await createOrganizationWithOwner({
      organizationName: `Flow B ${suffix}`,
      name: "Owner B",
      email: `flow-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const ws = await workspace.createWorkspace(oa(), { name: "WS" });
    const sp = await workspace.createSpace(oa(), { workspaceId: ws.id, name: "Sp" });
    const f = await workspace.createFolder(oa(), { spaceId: sp.id, name: "F" });
    workflowId = (await workspace.createWorkflowInFolder(oa(), { folderId: f.id, name: "Fluxo" })).id;
    otherListId = (await workspace.createWorkflowInFolder(oa(), { folderId: f.id, name: "Outra" })).id;
    const pipe = await getTaskPipelineForList(oa(), workflowId);
    phases = pipe.phases;
    custom = (await createTaskPhase(oa(), "GESTOR", pipe.pipelineId, { name: "Homologação" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [oa(), otherOrg.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`flow-a-${suffix}@test.local`, `flow-b-${suffix}@test.local`] } },
    });
  });

  it("sem status nem fase, a tarefa entra no Backlog com status backlog", async () => {
    const t = await createTask(oa(), { workflowId, title: "Sem fase informada" });
    expect(t.phaseId).toBe(byS("backlog"));
    expect(t.status).toBe("backlog");
  });

  it("fase personalizada grava status 'in_progress' e não conta como concluída", async () => {
    const t = await createTask(oa(), { workflowId, title: "Em homologação", phaseId: custom });
    expect(t.status).toBe("in_progress");
    const done = await moveTask(oa(), t.id, { phaseId: custom });
    expect(done.phaseId).toBe(custom);
    const count = await db.webhookDelivery.count({ where: { organizationId: oa(), event: "task.completed" } });
    expect(count).toBe(0);
  });

  it("status antigo ainda funciona: 'review' cai na fase Revisão", async () => {
    const t = await createTask(oa(), { workflowId, title: "Via status", status: "review" });
    expect(t.phaseId).toBe(byS("review"));
  });

  it("status que a lista não tem mais cai na primeira fase aberta", async () => {
    const reviewId = byS("review");
    await deleteTaskPhase(oa(), "GESTOR", reviewId, byS("todo"));
    const { phases: now } = await getTaskPipelineForList(oa(), workflowId);
    phases = now;
    const t = await createTask(oa(), { workflowId, title: "Status órfão", status: "review" });
    expect(t.phaseId).toBe(byS("backlog"));
    expect(t.status).toBe("backlog");
  });

  it("concluir pela fase final grava status 'done' e dispara o evento uma vez", async () => {
    const t = await createTask(oa(), { workflowId, title: "Concluir pela fase" });
    await moveTask(oa(), t.id, { phaseId: byS("done") });
    await moveTask(oa(), t.id, { phaseId: byS("done") });
    const row = await db.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.status).toBe("done");
    expect(await db.webhookDelivery.count({ where: { organizationId: oa(), event: "task.completed" } })).toBe(0);
  });

  it("status 'done' em updateTask também é a fase de conclusão", async () => {
    const t = await createTask(oa(), { workflowId, title: "Concluir por status" });
    const updated = await updateTask(oa(), t.id, { id: t.id, status: "done" }, org.user.id);
    expect(updated.phaseId).toBe(byS("done"));
  });

  it("fase de outra lista é recusada", async () => {
    const otherPhase = (await getTaskPipelineForList(oa(), otherListId)).phases[0].id;
    await expect(createTask(oa(), { workflowId, title: "Fase de fora", phaseId: otherPhase })).rejects.toMatchObject({
      code: "INVALID_TARGET",
    });
  });

  it("recorrência concluída pela fase cria a próxima ocorrência na fase A Fazer", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Rotina semanal",
      dueDate: new Date("2026-03-02T00:00:00.000Z").toISOString(),
      recurrence: { freq: "WEEKLY", weekday: 1 },
    });
    await moveTask(oa(), t.id, { phaseId: byS("done") });
    const next = await db.task.findFirstOrThrow({ where: { workflowId, title: "Rotina semanal", id: { not: t.id } } });
    expect(next.phaseId).toBe(byS("todo"));
    expect(next.status).toBe("todo");
  });

  it("isolamento: fase de outra organização não é aceita", async () => {
    const pipe = await getTaskPipelineForList(oa(), workflowId);
    await expect(
      createTask(otherOrg.organization.id, {
        workflowId: otherListId,
        title: "Intrusa",
        phaseId: pipe.phases[0].id,
      }),
    ).rejects.toThrow();
  });
});
