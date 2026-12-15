import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { getHomeSummary } from "@/lib/modules/home/service";
import { insertWorkflow } from "@/lib/modules/workflow/service";
import { createTask } from "@/lib/modules/task/service";

/** Tela inicial: tarefas abertas atribuídas à pessoa e avisos não lidos. */
describe("Tela inicial (integração)", () => {
  const suffix = Date.now();
  const email = `home-${suffix}@test.local`;
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgId: string;
  let userId: string;
  let workflowId: string;

  beforeAll(async () => {
    org = await createOrganizationWithOwner({ organizationName: `Home ${suffix}`, name: "Pessoa", email, password: "senhaSegura123" });
    orgId = org.organization.id;
    userId = org.user.id;
    const ws = await db.workspace.create({ data: { organizationId: orgId, name: "WS" } });
    const sp = await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "Sp" } });
    const fd = await db.folder.create({ data: { organizationId: orgId, spaceId: sp.id, name: "F" } });
    const wf = await db.$transaction((tx) =>
      insertWorkflow(tx, orgId, { folderId: fd.id, name: "Fluxo home", identifierUnique: false, allowBackward: false, allowSkipStages: false, allowReopen: false }),
    );
    workflowId = wf.id;
    await createTask(orgId, { workflowId, title: "Sem prazo", assigneeId: userId });
    await createTask(orgId, { workflowId, title: "Prazo longe", assigneeId: userId, dueDate: "2027-03-01T00:00:00.000Z" });
    await createTask(orgId, { workflowId, title: "Prazo perto", assigneeId: userId, dueDate: "2026-12-20T00:00:00.000Z" });
    const done = await createTask(orgId, { workflowId, title: "Já feita", assigneeId: userId });
    await db.task.update({ where: { id: done.id }, data: { status: "done", completedAt: new Date() } });
    await createTask(orgId, { workflowId, title: "De outra pessoa" });
    const area = await db.area.create({ data: { organizationId: orgId, name: "Area home" } });
    const group = await db.group.create({ data: { organizationId: orgId, areaId: area.id, name: "Grupo home" } });
    await db.workflowNotification.create({
      data: { organizationId: orgId, workflowId, taskId: done.id, groupId: group.id, message: "Aviso de teste" },
    });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email } });
  });

  it("lista só tarefas abertas atribuídas à pessoa, do prazo mais próximo ao mais distante", async () => {
    const summary = await getHomeSummary(orgId, { userId, role: "OWNER" });
    expect(summary.myTasks.map((t) => t.title)).toEqual(["Prazo perto", "Prazo longe", "Sem prazo"]);
    expect(summary.myTaskCount).toBe(3);
    expect(summary.myTasks[0].workflow.name).toBe("Fluxo home");
  });

  it("conta avisos não lidos para gestor", async () => {
    const summary = await getHomeSummary(orgId, { userId, role: "OWNER" });
    expect(summary.unreadCount).toBe(1);
    expect(summary.notifications[0].message).toBe("Aviso de teste");
  });

  it("sem tarefas atribuídas, a lista volta vazia", async () => {
    const summary = await getHomeSummary(orgId, { userId: "usuario-inexistente", role: "MEMBRO" });
    expect(summary.myTasks).toEqual([]);
    expect(summary.myTaskCount).toBe(0);
  });
});
