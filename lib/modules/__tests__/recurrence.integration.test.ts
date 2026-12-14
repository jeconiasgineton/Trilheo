import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { createTask, moveTask, updateTask } from "@/lib/modules/task/service";
import { createTaskSchema, updateTaskSchema } from "@/lib/modules/task/schemas";

/**
 * Fase 7 (tarefas recorrentes): concluir cria a próxima ocorrência uma só vez,
 * com a mesma atribuição; pausar e encerrar impedem a criação; o Kanban
 * também cria; e o isolamento por organização vale.
 */
describe("Tarefas recorrentes (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let workflowId: string;
  let assigneeId: string;

  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const keyOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Rec A ${suffix}`,
      name: "Owner A",
      email: `rec-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Rec B ${suffix}`,
      name: "Owner B",
      email: `rec-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const oa = orgA.organization.id;
    const ws = await workspace.createWorkspace(oa, { name: "WS" });
    const space = await workspace.createSpace(oa, { workspaceId: ws.id, name: "Sp" });
    const folder = await workspace.createFolder(oa, { spaceId: space.id, name: "F" });
    workflowId = (await workspace.createWorkflowInFolder(oa, { folderId: folder.id, name: "Rotinas" })).id;
    assigneeId = orgA.user.id;
  }, 30000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`rec-a-${suffix}@test.local`, `rec-b-${suffix}@test.local`] } },
    });
  });

  const oa = () => orgA.organization.id;
  const siblings = (title: string) => db.task.findMany({ where: { workflowId, title }, orderBy: { createdAt: "asc" } });

  it("aceite: tarefa mensal concluída em 31/01 gera a próxima em 28/02, com a mesma atribuição", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Revisão mensal de benefício",
      assigneeId,
      dueDate: day("2026-01-31").toISOString(),
      recurrence: { freq: "MONTHLY", monthDay: 31 },
    });
    await updateTask(oa(), t.id, { id: t.id, status: "done" }, orgA.user.id);

    const rows = await siblings("Revisão mensal de benefício");
    expect(rows).toHaveLength(2);
    const next = rows.find((r) => r.id !== t.id)!;
    expect(keyOf(next.dueDate)).toBe("2026-02-28");
    expect(next.status).toBe("todo");
    expect(next.assigneeId).toBe(assigneeId);
    expect(next.recurrence).toEqual({ freq: "MONTHLY", monthDay: 31 });
    const original = await db.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(original.recurrenceSpawnedId).toBe(next.id);
  });

  it("não duplica: concluir, reabrir e concluir de novo gera uma só próxima ocorrência", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Checagem semanal",
      dueDate: day("2026-03-02").toISOString(),
      recurrence: { freq: "WEEKLY", weekday: 1 },
    });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    await updateTask(oa(), t.id, { id: t.id, status: "todo" });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    expect(await siblings("Checagem semanal")).toHaveLength(2);
  });

  it("conclusões simultâneas da mesma tarefa geram uma só ocorrência", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Conciliação diária",
      dueDate: day("2026-04-10").toISOString(),
      recurrence: { freq: "DAILY" },
    });
    await Promise.all([
      updateTask(oa(), t.id, { id: t.id, status: "done" }),
      updateTask(oa(), t.id, { id: t.id, status: "done" }),
      updateTask(oa(), t.id, { id: t.id, status: "done" }),
    ]);
    expect(await siblings("Conciliação diária")).toHaveLength(2);
  });

  it("pausada não gera próxima ocorrência; ao retomar, a próxima conclusão gera", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Rotina pausada",
      dueDate: day("2026-05-05").toISOString(),
      recurrence: { freq: "DAILY" },
    });
    await updateTask(oa(), t.id, { id: t.id, recurrence: { freq: "DAILY", paused: true } });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    expect(await siblings("Rotina pausada")).toHaveLength(1);

    await updateTask(oa(), t.id, { id: t.id, status: "todo", recurrence: { freq: "DAILY" } });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    expect(await siblings("Rotina pausada")).toHaveLength(2);
  });

  it("encerrar a recorrência (regra nula) impede a criação", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Rotina encerrada",
      dueDate: day("2026-06-01").toISOString(),
      recurrence: { freq: "MONTHLY", monthDay: 1 },
    });
    await updateTask(oa(), t.id, { id: t.id, recurrence: null });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    expect(await siblings("Rotina encerrada")).toHaveLength(1);
    expect((await db.task.findUniqueOrThrow({ where: { id: t.id } })).recurrence).toBeNull();
  });

  it("mover para concluído no Kanban também gera a próxima ocorrência", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Relatório do Kanban",
      dueDate: day("2026-07-15").toISOString(),
      recurrence: { freq: "MONTHLY", monthDay: 15 },
    });
    await moveTask(oa(), t.id, "done");
    await moveTask(oa(), t.id, "done");
    const rows = await siblings("Relatório do Kanban");
    expect(rows).toHaveLength(2);
    expect(keyOf(rows.find((r) => r.id !== t.id)!.dueDate)).toBe("2026-08-15");
  });

  it("desloca a data de início pelo mesmo intervalo da data de entrega", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Com início",
      startDate: day("2026-08-08").toISOString(),
      dueDate: day("2026-08-10").toISOString(),
      recurrence: { freq: "WEEKLY", weekday: 1 },
    });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    const next = (await siblings("Com início")).find((r) => r.id !== t.id)!;
    expect(keyOf(next.dueDate)).toBe("2026-08-17");
    expect(keyOf(next.startDate)).toBe("2026-08-15");
  });

  it("tarefa sem data repete a partir do dia da conclusão", async () => {
    const t = await createTask(oa(), { workflowId, title: "Sem data repetida", recurrence: { freq: "DAILY" } });
    await updateTask(oa(), t.id, { id: t.id, status: "done" });
    const next = (await siblings("Sem data repetida")).find((r) => r.id !== t.id)!;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(keyOf(next.dueDate)).toBe(tomorrow);
  });

  it("schema rejeita regra inválida e aceita null para encerrar", () => {
    expect(createTaskSchema.safeParse({ workflowId: "x", title: "Abc", recurrence: { freq: "YEARLY" } }).success).toBe(false);
    expect(createTaskSchema.safeParse({ workflowId: "x", title: "Abc", recurrence: { freq: "MONTHLY", monthDay: 40 } }).success).toBe(false);
    expect(updateTaskSchema.safeParse({ id: "x", recurrence: null }).success).toBe(true);
  });

  it("outra organização não consegue concluir nem gerar ocorrência", async () => {
    const t = await createTask(oa(), {
      workflowId,
      title: "Isolada",
      dueDate: day("2026-09-01").toISOString(),
      recurrence: { freq: "DAILY" },
    });
    await expect(updateTask(orgB.organization.id, t.id, { id: t.id, status: "done" })).rejects.toThrow();
    expect(await siblings("Isolada")).toHaveLength(1);
  });
});
