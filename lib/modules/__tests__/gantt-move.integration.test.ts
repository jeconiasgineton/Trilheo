import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import { createTask, moveTaskDates } from "@/lib/modules/task/service";

/**
 * Fase 9 (Gantt arrastável): o lote de datas é tudo ou nada, e nunca altera
 * tarefa de outra organização.
 */
describe("Gantt: gravação das datas em lote (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let workflowId: string;
  let t1: string;
  let t2: string;
  let foreign: string;
  const utc = (k: string) => new Date(`${k}T00:00:00.000Z`);

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Gantt A ${suffix}`,
      name: "Owner A",
      email: `gantt-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Gantt B ${suffix}`,
      name: "Owner B",
      email: `gantt-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const oa = orgA.organization.id;
    const ws = await workspace.createWorkspace(oa, { name: "WS" });
    const sp = await workspace.createSpace(oa, { workspaceId: ws.id, name: "Sp" });
    const fd = await workspace.createFolder(oa, { spaceId: sp.id, name: "F" });
    workflowId = (await workspace.createWorkflowInFolder(oa, { folderId: fd.id, name: "L" })).id;
    t1 = (await createTask(oa, { workflowId, title: "Um", startDate: utc("2026-05-01").toISOString(), dueDate: utc("2026-05-03").toISOString() })).id;
    t2 = (await createTask(oa, { workflowId, title: "Dois", startDate: utc("2026-05-04").toISOString(), dueDate: utc("2026-05-06").toISOString() })).id;

    const wsB = await workspace.createWorkspace(orgB.organization.id, { name: "WS B" });
    const spB = await workspace.createSpace(orgB.organization.id, { workspaceId: wsB.id, name: "SpB" });
    const fdB = await workspace.createFolder(orgB.organization.id, { spaceId: spB.id, name: "FB" });
    const listB = await workspace.createWorkflowInFolder(orgB.organization.id, { folderId: fdB.id, name: "LB" });
    foreign = (await createTask(orgB.organization.id, { workflowId: listB.id, title: "Alheia" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: { email: { in: [`gantt-a-${suffix}@test.local`, `gantt-b-${suffix}@test.local`] } },
    });
  });

  it("grava várias datas de uma vez", async () => {
    const oa = orgA.organization.id;
    await moveTaskDates(oa, [
      { id: t1, startDate: utc("2026-05-08").toISOString(), dueDate: utc("2026-05-10").toISOString() },
      { id: t2, startDate: utc("2026-05-11").toISOString(), dueDate: utc("2026-05-13").toISOString() },
    ]);
    const a = await db.task.findUniqueOrThrow({ where: { id: t1 } });
    const b = await db.task.findUniqueOrThrow({ where: { id: t2 } });
    expect(a.startDate?.toISOString().slice(0, 10)).toBe("2026-05-08");
    expect(b.dueDate?.toISOString().slice(0, 10)).toBe("2026-05-13");
  });

  it("se uma tarefa do lote não existir na organização, nada é gravado", async () => {
    const oa = orgA.organization.id;
    const before = await db.task.findUniqueOrThrow({ where: { id: t1 } });
    await expect(
      moveTaskDates(oa, [
        { id: t1, startDate: utc("2026-06-01").toISOString(), dueDate: utc("2026-06-02").toISOString() },
        { id: foreign, startDate: utc("2026-06-01").toISOString(), dueDate: utc("2026-06-02").toISOString() },
      ]),
    ).rejects.toMatchObject({ message: expect.stringContaining("não encontrado") });
    const after = await db.task.findUniqueOrThrow({ where: { id: t1 } });
    expect(after.startDate?.getTime()).toBe(before.startDate?.getTime());
    expect((await db.task.findUniqueOrThrow({ where: { id: foreign } })).startDate).toBeNull();
  });
});
