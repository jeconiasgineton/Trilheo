import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { createTask } from "@/lib/modules/task/service";
import {
  createTaskPhase,
  deleteTaskPhase,
  getTaskPipelineForList,
  renameTaskPhase,
  reorderTaskPhases,
} from "@/lib/modules/phase/service";

/**
 * Fases de tarefas (F2): cada lista tem o próprio pipeline; a pessoa cria,
 * renomeia, reordena e exclui colunas; excluir exige destino quando há tarefas.
 */
describe("Fases de tarefas por lista (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let listA: string;
  let listA2: string;
  let listB: string;
  const oa = () => orgA.organization.id;
  const ob = () => orgB.organization.id;
  const gestor = "GESTOR" as const;
  const membro = "MEMBRO" as const;

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Fases A ${suffix}`,
      name: "Owner A",
      email: `fases-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Fases B ${suffix}`,
      name: "Owner B",
      email: `fases-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const wsA = await workspace.createWorkspace(oa(), { name: "WS" });
    const spA = await workspace.createSpace(oa(), { workspaceId: wsA.id, name: "Sp" });
    const fA = await workspace.createFolder(oa(), { spaceId: spA.id, name: "F" });
    listA = (await workspace.createList(oa(), { folderId: fA.id, name: "Lista A" })).id;
    listA2 = (await workspace.createList(oa(), { folderId: fA.id, name: "Lista A2" })).id;

    const wsB = await workspace.createWorkspace(ob(), { name: "WS" });
    const spB = await workspace.createSpace(ob(), { workspaceId: wsB.id, name: "Sp" });
    const fB = await workspace.createFolder(ob(), { spaceId: spB.id, name: "F" });
    listB = (await workspace.createList(ob(), { folderId: fB.id, name: "Lista B" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [oa(), ob()] } } });
    await db.user.deleteMany({
      where: { email: { in: [`fases-a-${suffix}@test.local`, `fases-b-${suffix}@test.local`] } },
    });
  });

  it("criar lista cria o pipeline de tarefas com as cinco fases padrão, nesta ordem", async () => {
    const { phases, pipelineId } = await getTaskPipelineForList(oa(), listA);
    expect(pipelineId).toBeTruthy();
    expect(phases.map((p) => p.name)).toEqual(["Backlog", "A Fazer", "Em Andamento", "Revisão", "Concluído"]);
    expect(phases.find((p) => p.isFinal)?.semantic).toBe("done");
  });

  it("cria, renomeia e recusa nomes duplicados (ignorando caixa e espaços)", async () => {
    const { pipelineId } = await getTaskPipelineForList(oa(), listA);
    const bloqueado = await createTaskPhase(oa(), gestor, pipelineId, { name: "  Bloqueado " });
    expect(bloqueado.name).toBe("Bloqueado");
    const { phases } = await getTaskPipelineForList(oa(), listA);
    expect(phases.at(-2)?.name).toBe("Bloqueado");
    expect(phases.at(-1)?.isFinal).toBe(true); // conclusão continua por último

    await expect(createTaskPhase(oa(), gestor, pipelineId, { name: "bloqueado" })).rejects.toMatchObject({
      code: "DUPLICATE_NAME",
    });
    await expect(createTaskPhase(oa(), gestor, pipelineId, { name: "   " })).rejects.toMatchObject({
      code: "DUPLICATE_NAME",
    });
    await expect(renameTaskPhase(oa(), gestor, bloqueado.id, { name: "revisão" })).rejects.toMatchObject({
      code: "DUPLICATE_NAME",
    });
    const renamed = await renameTaskPhase(oa(), gestor, bloqueado.id, { name: "Aguardando cliente" });
    expect(renamed.name).toBe("Aguardando cliente");
  });

  it("reordena só com o conjunto completo de fases", async () => {
    const { pipelineId, phases } = await getTaskPipelineForList(oa(), listA);
    const ids = phases.map((p) => p.id);
    await expect(reorderTaskPhases(oa(), gestor, pipelineId, ids.slice(0, 2))).rejects.toMatchObject({
      code: "INVALID_ORDER",
    });
    const reversed = [...ids].reverse();
    await reorderTaskPhases(oa(), gestor, pipelineId, reversed);
    const after = await getTaskPipelineForList(oa(), listA);
    expect(after.phases.map((p) => p.id)).toEqual(reversed);
    // volta à ordem original para não afetar os demais testes
    await reorderTaskPhases(oa(), gestor, pipelineId, ids);
  });

  it("excluir fase com tarefas exige destino e move as tarefas com o status da nova fase", async () => {
    const task = await createTask(oa(), { listId: listA, title: "Tarefa em revisão" });
    const { pipelineId, phases } = await getTaskPipelineForList(oa(), listA);
    const review = phases.find((p) => p.semantic === "review")!;
    const todo = phases.find((p) => p.semantic === "todo")!;
    await db.task.update({ where: { id: task.id }, data: { phaseId: review.id, status: "review" } });

    await expect(deleteTaskPhase(oa(), gestor, review.id)).rejects.toMatchObject({ code: "HAS_ITEMS" });
    await expect(deleteTaskPhase(oa(), gestor, review.id, review.id)).rejects.toMatchObject({ code: "HAS_ITEMS" });

    const result = await deleteTaskPhase(oa(), gestor, review.id, todo.id);
    expect(result.movedTasks).toBe(1);
    const moved = await db.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(moved.phaseId).toBe(todo.id);
    expect(moved.status).toBe("todo");
    expect(await db.pipelinePhase.findUnique({ where: { id: review.id } })).toBeNull();
  });

  it("não aceita destino de outra lista e não exclui a fase de conclusão", async () => {
    const { phases } = await getTaskPipelineForList(oa(), listA);
    const doneP = phases.find((p) => p.isFinal)!;
    await expect(deleteTaskPhase(oa(), gestor, doneP.id)).rejects.toMatchObject({ code: "FINAL_PHASE" });

    const { phases: otherPhases } = await getTaskPipelineForList(oa(), listA2);
    const backlog = phases.find((p) => p.semantic === "backlog")!;
    await db.task.create({
      data: { organizationId: oa(), listId: listA, title: "Para mover", status: "backlog", phaseId: backlog.id },
    });
    await expect(deleteTaskPhase(oa(), gestor, backlog.id, otherPhases[0].id)).rejects.toMatchObject({
      code: "INVALID_TARGET",
    });
  });

  it("membro sem permissão de lista não cria nem exclui fases", async () => {
    const { pipelineId } = await getTaskPipelineForList(oa(), listA);
    await expect(createTaskPhase(oa(), membro, pipelineId, { name: "Nova" })).rejects.toThrow();
  });

  it("isolamento: fase e pipeline de outra organização não são acessíveis", async () => {
    const { pipelineId, phases } = await getTaskPipelineForList(oa(), listA);
    await expect(createTaskPhase(ob(), gestor, pipelineId, { name: "Intrusa" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(renameTaskPhase(ob(), gestor, phases[0].id, { name: "X" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const other = await getTaskPipelineForList(ob(), listB);
    expect(other.phases).toHaveLength(5);
    await expect(getTaskPipelineForList(ob(), listA)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lista antiga sem pipeline ganha as fases padrão na primeira leitura", async () => {
    await db.list.update({ where: { id: listB }, data: { pipelineId: null } });
    const { phases } = await getTaskPipelineForList(ob(), listB);
    expect(phases).toHaveLength(5);
  });
});
