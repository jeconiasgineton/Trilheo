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
    const day = 86_400_000;
    await createTask(orgId, { workflowId, title: "Prazo longe", assigneeId: userId, dueDate: new Date(Date.now() + 60 * day).toISOString() });
    await createTask(orgId, { workflowId, title: "Prazo perto", assigneeId: userId, dueDate: new Date(Date.now() + 1 * day).toISOString() });
    await createTask(orgId, { workflowId, title: "Vencida", assigneeId: userId, dueDate: new Date(Date.now() - 3 * day).toISOString() });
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
    expect(summary.myTasks.map((t) => t.title)).toEqual(["Vencida", "Prazo perto", "Prazo longe", "Sem prazo"]);
    expect(summary.myTaskCount).toBe(4);
    expect(summary.overdueCount).toBe(1);
    expect(summary.myTasks[0].workflow.name).toBe("Fluxo home");
  });

  it("conta avisos não lidos para gestor", async () => {
    const summary = await getHomeSummary(orgId, { userId, role: "OWNER" });
    expect(summary.unreadCount).toBe(1);
    expect(summary.notifications[0].message).toBe("Aviso de teste");
  });

  it("conclusões por dia cobrem 7 dias e contam a tarefa concluída hoje", async () => {
    const summary = await getHomeSummary(orgId, { userId, role: "OWNER" });
    expect(summary.completedByDay).toHaveLength(7);
    expect(summary.completedByDay[6].count).toBe(1);
    expect(summary.completedWeekCount).toBe(1);
  });

  it("progresso dos workflows visíveis: concluídas sobre o total", async () => {
    const summary = await getHomeSummary(orgId, { userId, role: "OWNER" });
    const wf = summary.workflows.find((w) => w.name === "Fluxo home");
    expect(wf).toBeDefined();
    expect(wf!.done).toBe(1);
    expect(wf!.open).toBe(5);
    expect(wf!.progress).toBe(17);
  });

  it("sem tarefas atribuídas, a lista volta vazia", async () => {
    const summary = await getHomeSummary(orgId, { userId: "usuario-inexistente", role: "MEMBRO" });
    expect(summary.myTasks).toEqual([]);
    expect(summary.myTaskCount).toBe(0);
  });
});
