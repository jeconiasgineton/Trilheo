import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { createComment } from "@/lib/modules/comment/service";
import * as workspace from "@/lib/modules/workspace/service";
import * as innovation from "@/lib/modules/innovation/service";
import { createTask, updateTask } from "@/lib/modules/task/service";
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/modules/notification/service";

/**
 * Fase 5 (notificações gerais e menções): avisos só para quem está na
 * organização e não é convidado; menção não duplica aviso de responsável;
 * ninguém avisa a si mesmo; avisos não vazam entre organizações.
 */
describe("Notificações gerais e menções (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let bruno: { id: string };
  let carla: { id: string };
  let anaSouza: { id: string };
  let anaLima: { id: string };
  let outsider: { id: string };
  let taskId: string;
  let ideaId: string;

  async function addUser(orgId: string, name: string, role: "MEMBRO" | "CONVIDADO", email: string) {
    const user = await db.user.create({ data: { email, name, passwordHash: "x" } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role } });
    return user;
  }

  const notificationsFor = (orgId: string, userId: string) =>
    db.notification.findMany({ where: { organizationId: orgId, recipientId: userId } });

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Notif A ${suffix}`,
      name: "Ana Owner",
      email: `notif-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Notif B ${suffix}`,
      name: "Owner B",
      email: `notif-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const oa = orgA.organization.id;
    const ob = orgB.organization.id;

    bruno = await addUser(oa, "Bruno Lima", "MEMBRO", `bruno-${suffix}@test.local`);
    carla = await addUser(oa, "Carla Dias", "CONVIDADO", `carla-${suffix}@test.local`);
    anaSouza = await addUser(oa, "Ana Souza", "MEMBRO", `ana-souza-${suffix}@test.local`);
    anaLima = await addUser(oa, "Ana Lima", "MEMBRO", `ana-lima-${suffix}@test.local`);
    outsider = await addUser(ob, "Otavio Teste", "MEMBRO", `otavio-${suffix}@test.local`);

    const ws = await workspace.createWorkspace(oa, { name: "WS" });
    const space = await workspace.createSpace(oa, { workspaceId: ws.id, name: "Sp" });
    const folder = await workspace.createFolder(oa, { spaceId: space.id, name: "F" });
    const list = await workspace.createWorkflowInFolder(oa, { folderId: folder.id, name: "L" });
    taskId = (await createTask(oa, { workflowId: list.id, title: "Tarefa avisos" })).id;

    const pipeline = await innovation.createPipeline(oa, { name: "P" });
    const board = await innovation.createBoard(oa, { name: "B", pipelineId: pipeline.id });
    ideaId = (await innovation.createIdea(oa, orgA.user.id, { boardId: board.id, title: "Ideia avisos" })).id;
  }, 30000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({
      where: {
        email: {
          in: [
            `notif-a-${suffix}@test.local`,
            `notif-b-${suffix}@test.local`,
            `bruno-${suffix}@test.local`,
            `carla-${suffix}@test.local`,
            `ana-souza-${suffix}@test.local`,
            `ana-lima-${suffix}@test.local`,
            `otavio-${suffix}@test.local`,
          ],
        },
      },
    });
  });

  it("atribuir tarefa a outra pessoa avisa o novo responsável, não quem atribuiu", async () => {
    const oa = orgA.organization.id;
    await updateTask(oa, taskId, { id: taskId, assigneeId: bruno.id } as never, orgA.user.id);
    const toBruno = await notificationsFor(oa, bruno.id);
    expect(toBruno.map((n) => n.kind)).toEqual(["ASSIGNED"]);
    expect(toBruno[0].actorId).toBe(orgA.user.id);
    expect(await notificationsFor(oa, orgA.user.id)).toHaveLength(0);
  });

  it("atribuir a convidado não gera aviso", async () => {
    const oa = orgA.organization.id;
    await updateTask(oa, taskId, { id: taskId, assigneeId: carla.id } as never, orgA.user.id);
    expect(await notificationsFor(oa, carla.id)).toHaveLength(0);
  });

  it("menção a membro gera MENTION; quem é responsável e foi citado recebe só um aviso", async () => {
    const oa = orgA.organization.id;
    // Bruno é responsável pela tarefa e também é citado: um único aviso (MENTION).
    await updateTask(oa, taskId, { id: taskId, assigneeId: bruno.id } as never, orgA.user.id);
    await createComment(oa, orgA.user.id, {
      commentableType: "Task",
      commentableId: taskId,
      body: "@Bruno veja isso, e @Carla também",
    });
    const toBruno = (await notificationsFor(oa, bruno.id)).filter((n) => n.kind !== "ASSIGNED");
    expect(toBruno.map((n) => n.kind)).toEqual(["MENTION"]);
    expect(toBruno[0].message).toContain("Ana Owner mencionou você");
    expect(toBruno[0].message).not.toContain("veja isso");
    // Convidada citada não recebe nada.
    expect(await notificationsFor(oa, carla.id)).toHaveLength(0);
  });

  it("primeiro nome repetido na organização não notifica nenhuma das Anas", async () => {
    const oa = orgA.organization.id;
    await createComment(oa, orgA.user.id, { commentableType: "Task", commentableId: taskId, body: "@Ana, pode ver?" });
    expect(await notificationsFor(oa, anaSouza.id)).toHaveLength(0);
    expect(await notificationsFor(oa, anaLima.id)).toHaveLength(0);
  });

  it("comentário sem menção avisa o responsável pela tarefa", async () => {
    const oa = orgA.organization.id;
    await updateTask(oa, taskId, { id: taskId, assigneeId: anaSouza.id } as never, orgA.user.id);
    await createComment(oa, orgA.user.id, { commentableType: "Task", commentableId: taskId, body: "Atualização rápida" });
    const toAna = await notificationsFor(oa, anaSouza.id);
    expect(toAna.map((n) => n.kind).sort()).toEqual(["ASSIGNED", "TASK_COMMENT"]);
    expect(toAna.find((n) => n.kind === "TASK_COMMENT")?.message).toContain("comentou na sua tarefa");
  });

  it("autor não recebe aviso por mencionar a si mesmo", async () => {
    const oa = orgA.organization.id;
    const before = (await notificationsFor(oa, orgA.user.id)).length;
    await createComment(oa, orgA.user.id, { commentableType: "Task", commentableId: taskId, body: "@Ana Owner anotação" });
    expect(await notificationsFor(oa, orgA.user.id)).toHaveLength(before);
  });

  it("menção em ideia gera MENTION com o tipo IDEA", async () => {
    const oa = orgA.organization.id;
    await createComment(oa, orgA.user.id, { commentableType: "Idea", commentableId: ideaId, body: "@bruno, sua opinião?" });
    const toBruno = await db.notification.findFirst({
      where: { organizationId: oa, recipientId: bruno.id, entityType: "IDEA", entityId: ideaId },
    });
    expect(toBruno?.kind).toBe("MENTION");
  });

  it("quem não está na organização, mesmo com nome citado, não recebe aviso e não vaza entre orgs", async () => {
    const oa = orgA.organization.id;
    const ob = orgB.organization.id;
    await createComment(oa, orgA.user.id, { commentableType: "Task", commentableId: taskId, body: "@Otavio olha isso" });
    expect(await notificationsFor(oa, outsider.id)).toHaveLength(0);
    expect(await notificationsFor(ob, outsider.id)).toHaveLength(0);
    expect(await listNotifications(ob, bruno.id)).toEqual([]);
  });

  it("contagem de não lidos, marcar um e marcar todos; outra organização não altera", async () => {
    const oa = orgA.organization.id;
    const ob = orgB.organization.id;
    const unreadBefore = await countUnreadNotifications(oa, bruno.id);
    expect(unreadBefore).toBeGreaterThan(0);

    const [first] = await listNotifications(oa, bruno.id);
    await markNotificationRead(ob, bruno.id, first.id); // outra organização: nada muda
    expect(await countUnreadNotifications(oa, bruno.id)).toBe(unreadBefore);

    await markNotificationRead(oa, bruno.id, first.id);
    expect(await countUnreadNotifications(oa, bruno.id)).toBe(unreadBefore - 1);

    const marked = await markAllNotificationsRead(oa, bruno.id);
    expect(marked).toBe(unreadBefore - 1);
    expect(await countUnreadNotifications(oa, bruno.id)).toBe(0);
  });

  it("pessoa de uma organização não lê avisos da outra", async () => {
    expect(await listNotifications(orgB.organization.id, bruno.id)).toEqual([]);
    expect(await countUnreadNotifications(orgB.organization.id, bruno.id)).toBe(0);
  });
});
