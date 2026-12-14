import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { exportCsv } from "@/lib/modules/export";
import { can } from "@/lib/modules/permissions";
import { createWorkspace, createSpace, createFolder, createWorkflowInFolder } from "@/lib/modules/workspace/service";
import { createTask } from "@/lib/modules/task/service";

/** Exportação segue as mesmas regras de organização das telas e não vaza entre tenants. */
describe("Exportação CSV", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let listA: string;

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `ExpA ${suffix}`,
      name: "Dona A",
      email: `exp-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `ExpB ${suffix}`,
      name: "Dono B",
      email: `exp-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const ws = await createWorkspace(orgA.organization.id, { name: "WS" });
    const space = await createSpace(orgA.organization.id, { workspaceId: ws.id, name: "Sp" });
    const folder = await createFolder(orgA.organization.id, { spaceId: space.id, name: "F" });
    const list = await createWorkflowInFolder(orgA.organization.id, { folderId: folder.id, name: "L" });
    listA = list.id;
    const parent = await createTask(orgA.organization.id, { workflowId: listA, title: "=pai perigosa" });
    await createTask(orgA.organization.id, { workflowId: listA, title: "Subtarefa; com ponto e vírgula", parentTaskId: parent.id });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA.organization.id, orgB.organization.id] } } });
    await db.user.deleteMany({ where: { email: { in: [`exp-a-${suffix}@test.local`, `exp-b-${suffix}@test.local`] } } });
  });

  it("exporta subtarefas com a tarefa pai, em CSV com BOM e separador pedido", async () => {
    const { filename, body } = await exportCsv(orgA.organization.id, "tasks", { sep: ";", id: listA });
    expect(filename).toMatch(/^trilheo-tarefas-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(body.startsWith("﻿")).toBe(true);
    expect(body).toContain("Título;Tarefa pai;Status");
    expect(body).toContain("'=pai perigosa");
    expect(body).toContain('"Subtarefa; com ponto e vírgula";\'=pai perigosa');
  });

  it("lista de outra organização não é exportada", async () => {
    await expect(exportCsv(orgB.organization.id, "tasks", { sep: ";", id: listA })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("tipo que exige id recusa a chamada sem id", async () => {
    await expect(exportCsv(orgA.organization.id, "tasks", { sep: ";" })).rejects.toMatchObject({
      code: "MISSING_ID",
    });
  });

  it("permissão: convidado não exporta; membro exporta", () => {
    expect(can("CONVIDADO", "export:data")).toBe(false);
    expect(can("MEMBRO", "export:data")).toBe(true);
  });
});
