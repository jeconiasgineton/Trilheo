import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { getWorkspaceOverview } from "@/lib/modules/workspace/overview";
import { insertWorkflow } from "@/lib/modules/workflow/service";
import { createTask } from "@/lib/modules/task/service";

/** Tela de Workspace: contagens por espaço, atrasos, gargalo, atenção e visibilidade. */
describe("Visão geral do Workspace (integração)", () => {
  const suffix = Date.now();
  const email = `wsov-${suffix}@test.local`;
  const memberEmail = `wsov-membro-${suffix}@test.local`;
  let orgId: string;
  let userId: string;
  let memberId: string;
  let spaceA: string;
  let spaceB: string;
  let spaceEmpty: string;
  let wfA: string;
  let wfRestricted: string;
  let lateTaskId: string;
  let todayTaskId: string;

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({
      organizationName: `WS overview ${suffix}`,
      name: "Dona",
      email,
      password: "senhaSegura123",
    });
    orgId = org.organization.id;
    userId = org.user.id;

    const ws = await db.workspace.create({ data: { organizationId: orgId, name: "Escritório" } });
    spaceA = (await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "Logística", order: 0 } })).id;
    spaceB = (await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "Projetos", order: 1 } })).id;
    spaceEmpty = (await db.space.create({ data: { organizationId: orgId, workspaceId: ws.id, name: "Compras", order: 2 } })).id;
    const folderA = await db.folder.create({ data: { organizationId: orgId, spaceId: spaceA, name: "F A" } });
    const folderB = await db.folder.create({ data: { organizationId: orgId, spaceId: spaceB, name: "F B" } });

    const flow = { allowBackward: false, allowSkipStages: false, allowReopen: false, identifierUnique: false };
    wfA = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: folderA.id, name: "Recebimento", ...flow }))).id;
    const wfB = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: folderB.id, name: "Plano", ...flow }))).id;
    wfRestricted = (await db.$transaction((tx) => insertWorkflow(tx, orgId, { folderId: folderA.id, name: "Restrito", ...flow }))).id;
    const area = await db.area.create({ data: { organizationId: orgId, name: "Área restrita" } });
    await db.workflow.update({ where: { id: wfRestricted }, data: { areaId: area.id } });

    const day = 86_400_000;
    const late = await createTask(orgId, { workflowId: wfA, title: "Atrasada", assigneeId: userId, dueDate: new Date(Date.now() - 2 * day).toISOString() });
    lateTaskId = late.id;
    const today = await createTask(orgId, { workflowId: wfA, title: "Vence hoje", assigneeId: userId, dueDate: new Date().toISOString() });
    todayTaskId = today.id;
    const done = await createTask(orgId, { workflowId: wfA, title: "Concluída" });
    await db.task.update({ where: { id: done.id }, data: { status: "done", completedAt: new Date() } });
    await createTask(orgId, { workflowId: wfA, title: "Sem prazo" });
    await createTask(orgId, { workflowId: wfRestricted, title: "Restrita atrasada", assigneeId: userId, dueDate: new Date(Date.now() - 5 * day).toISOString() });
    await createTask(orgId, { workflowId: wfB, title: "Plano em dia", dueDate: new Date(Date.now() + 9 * day).toISOString() });

    // Pessoa comum, em um grupo de outra área: vê os workflows sem área, não o restrito.
    const member = await db.user.create({ data: { email: memberEmail, name: "Membro", passwordHash: "x" } });
    memberId = member.id;
    await db.organizationMember.create({ data: { organizationId: orgId, userId: memberId, role: "MEMBRO" } });
    const otherArea = await db.area.create({ data: { organizationId: orgId, name: "Outra área" } });
    const group = await db.group.create({ data: { organizationId: orgId, areaId: otherArea.id, name: "Grupo" } });
    await db.groupMember.create({ data: { organizationId: orgId, groupId: group.id, userId: memberId } });
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: ws.id, userId: memberId, role: "MEMBRO" } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: [email, memberEmail] } } });
  });

  it("gestor vê todos os workflows e conta abertas, atrasadas, de hoje e concluídas por espaço", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId, role: "OWNER" });
    const spaces = overview.workspaces[0].spaces;
    const a = spaces.find((s) => s.id === spaceA)!;
    expect(a.workflowCount).toBe(2);
    expect(a.open).toBe(4);
    expect(a.done).toBe(1);
    expect(a.late).toBe(2);
    expect(a.today).toBe(1);
    expect(a.progress).toBe(20);
    expect(a.lastUpdate).not.toBeNull();
  });

  it("o gargalo é a fase com mais tarefas atrasadas; sem atrasos, fica nulo", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId, role: "OWNER" });
    const spaces = overview.workspaces[0].spaces;
    const a = spaces.find((s) => s.id === spaceA)!;
    const b = spaces.find((s) => s.id === spaceB)!;
    const latePhase = await db.task.findUniqueOrThrow({ where: { id: lateTaskId }, select: { phase: { select: { name: true } } } });
    expect(a.bottleneck).toBe(latePhase.phase.name);
    expect(b.late).toBe(0);
    expect(b.bottleneck).toBeNull();
  });

  it("espaço sem workflows aparece com zeros", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId, role: "OWNER" });
    const empty = overview.workspaces[0].spaces.find((s) => s.id === spaceEmpty)!;
    expect(empty.workflowCount).toBe(0);
    expect(empty.open).toBe(0);
    expect(empty.progress).toBe(0);
    expect(empty.lastUpdate).toBeNull();
    expect(empty.members).toEqual([]);
  });

  it("totais da organização e fluxo no prazo sobre as tarefas abertas", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId, role: "OWNER" });
    expect(overview.totals.spaces).toBe(3);
    expect(overview.totals.workflows).toBe(3);
    expect(overview.totals.open).toBe(5);
    expect(overview.totals.late).toBe(2);
    expect(overview.totals.today).toBe(1);
    expect(overview.totals.onTimePct).toBe(60);
  });

  it("lista de atenção: atrasadas primeiro, da mais antiga; depois as de hoje", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId, role: "OWNER" });
    const kinds = overview.attention.map((a) => a.kind);
    expect(kinds).toEqual(["late", "late", "today"]);
    expect(overview.attention[0].title).toBe("Restrita atrasada");
    expect(overview.attention.at(-1)!.taskId).toBe(todayTaskId);
    expect(overview.attention.find((a) => a.taskId === lateTaskId)!.daysLate).toBe(2);
  });

  it("quem não está no grupo do workflow restrito não vê as tarefas dele", async () => {
    const overview = await getWorkspaceOverview(orgId, { userId: memberId, role: "MEMBRO" });
    const a = overview.workspaces[0].spaces.find((s) => s.id === spaceA)!;
    expect(a.workflowCount).toBe(1);
    expect(a.late).toBe(1);
    expect(overview.attention.every((x) => x.workflowId === wfA)).toBe(true);
    expect(overview.attention.map((x) => x.taskId)).not.toContain(
      (await db.task.findFirstOrThrow({ where: { workflowId: wfRestricted }, select: { id: true } })).id,
    );
  });
});
