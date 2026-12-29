import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { getWorkspaceMembersPanel, addWorkspaceMember, removeWorkspaceMember, setWorkspaceMemberRole } from "@/lib/modules/workspace/members";

/** Pessoas de um workspace: quem adiciona, quem muda papel e quem não pode ser adicionado. */
describe("Pessoas de um workspace (integração)", () => {
  const suffix = Date.now();
  const emails = {
    owner: `wsm-owner-${suffix}@test.local`,
    admin: `wsm-admin-${suffix}@test.local`,
    gestor: `wsm-gestor-${suffix}@test.local`,
    membro: `wsm-membro-${suffix}@test.local`,
    outro: `wsm-outro-${suffix}@test.local`,
  };
  let orgId: string;
  let ids: Record<keyof typeof emails, string>;
  let ws: string;
  let wsOutro: string;

  const viewer = (key: keyof typeof emails, role: "OWNER" | "ADMIN" | "GESTOR" | "MEMBRO") => ({ userId: ids[key], role });

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `WS pessoas ${suffix}`, name: "Dona", email: emails.owner, password: "senhaSegura123" });
    orgId = org.organization.id;
    ids = { owner: org.user.id } as Record<keyof typeof emails, string>;
    for (const [key, role] of [["admin", "ADMIN"], ["gestor", "GESTOR"], ["membro", "MEMBRO"], ["outro", "MEMBRO"]] as const) {
      const u = await db.user.create({ data: { email: emails[key], name: key, passwordHash: "x" } });
      ids[key] = u.id;
      await db.organizationMember.create({ data: { organizationId: orgId, userId: u.id, role } });
    }
    ws = (await db.workspace.create({ data: { organizationId: orgId, name: "WS A" } })).id;
    wsOutro = (await db.workspace.create({ data: { organizationId: orgId, name: "WS B" } })).id;
    // O gestor pertence a WS A (pode gerenciar); o membro ainda não foi adicionado.
    await db.workspaceMember.create({ data: { organizationId: orgId, workspaceId: ws, userId: ids.gestor, role: "GESTOR" } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
  });

  it("GESTOR do workspace adiciona uma pessoa como convidado", async () => {
    await addWorkspaceMember(orgId, viewer("gestor", "GESTOR"), ws, ids.membro);
    const row = await db.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: ws, userId: ids.membro } } });
    expect(row.role).toBe("CONVIDADO");
  });

  it("MEMBRO não adiciona nem remove pessoas", async () => {
    await expect(addWorkspaceMember(orgId, viewer("membro", "MEMBRO"), ws, ids.outro)).rejects.toThrow();
    await expect(removeWorkspaceMember(orgId, viewer("membro", "MEMBRO"), ws, ids.membro)).rejects.toThrow();
  });

  it("não adiciona ADMIN nem OWNER, porque já veem todos os workspaces", async () => {
    await expect(addWorkspaceMember(orgId, viewer("gestor", "GESTOR"), ws, ids.admin)).rejects.toThrow("já veem todos");
    await expect(addWorkspaceMember(orgId, viewer("gestor", "GESTOR"), ws, ids.owner)).rejects.toThrow("já veem todos");
  });

  it("GESTOR que não pertence ao workspace não o enxerga nem gerencia", async () => {
    await expect(addWorkspaceMember(orgId, viewer("gestor", "GESTOR"), wsOutro, ids.outro)).rejects.toThrow("não encontrado");
    await expect(getWorkspaceMembersPanel(orgId, wsOutro, viewer("gestor", "GESTOR"))).rejects.toThrow("não encontrado");
  });

  it("só ADMIN e OWNER mudam o papel dentro do workspace", async () => {
    await expect(setWorkspaceMemberRole(orgId, viewer("gestor", "GESTOR"), ws, ids.membro, "LIDER")).rejects.toThrow();
    await setWorkspaceMemberRole(orgId, viewer("admin", "ADMIN"), ws, ids.membro, "LIDER");
    const row = await db.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: ws, userId: ids.membro } } });
    expect(row.role).toBe("LIDER");
  });

  it("o painel lista as pessoas e as candidatas só para quem gerencia", async () => {
    const panel = await getWorkspaceMembersPanel(orgId, ws, viewer("gestor", "GESTOR"));
    expect(panel.members.map((m) => m.id).sort()).toEqual([ids.gestor, ids.membro].sort());
    // Candidatas: quem não está no workspace e não é ADMIN/OWNER.
    expect(panel.candidates?.map((c) => c.id)).toEqual([ids.outro]);
    const asMembro = await getWorkspaceMembersPanel(orgId, ws, viewer("membro", "MEMBRO"));
    expect(asMembro.candidates).toBeNull();
  });

  it("remover a pessoa tira o acesso ao workspace", async () => {
    await removeWorkspaceMember(orgId, viewer("gestor", "GESTOR"), ws, ids.membro);
    const gone = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ws, userId: ids.membro } } });
    expect(gone).toBeNull();
  });
});
