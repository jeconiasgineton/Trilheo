import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { authOptions } from "@/lib/modules/auth";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as org from "@/lib/modules/organization/service";
import { OrganizationError } from "@/lib/modules/organization/service";

/** Uma pessoa em várias organizações: criar, renomear, sair e trocar a organização ativa. */
describe("Organizações (integração)", () => {
  const suffix = Date.now();
  const emails = { dona: `org-dona-${suffix}@test.local`, membro: `org-membro-${suffix}@test.local` };
  let orgA: string;
  let orgB: string;
  let donaId: string;
  let membroId: string;
  let slugB: string;

  beforeAll(async () => {
    const a = await createOrganizationWithOwner({ organizationName: `Org A ${suffix}`, name: "Dona", email: emails.dona, password: "senhaSegura123" });
    orgA = a.organization.id;
    donaId = a.user.id;
    const m = await db.user.create({ data: { email: emails.membro, name: "Membro", passwordHash: "x" } });
    membroId = m.id;
    await db.organizationMember.create({ data: { organizationId: orgA, userId: membroId, role: "MEMBRO" } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [orgA, orgB].filter(Boolean) } } });
    await db.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
  });

  it("criar organização: quem cria é OWNER, e a pessoa passa a ter as duas", async () => {
    const created = await org.createOrganizationForUser(membroId, `Org B ${suffix}`);
    orgB = created.id;
    slugB = created.slug;
    const mine = await org.listMyOrganizations(membroId);
    expect(mine.map((o) => o.id)).toEqual([orgA, orgB]);
    expect(mine.find((o) => o.id === orgB)?.role).toBe("OWNER");
    expect(mine.find((o) => o.id === orgA)?.role).toBe("MEMBRO");
  });

  it("renomear: só ADMIN e OWNER", async () => {
    await expect(org.renameOrganization(orgA, { role: "MEMBRO" }, "Novo nome")).rejects.toThrow();
    const renamed = await org.renameOrganization(orgA, { role: "ADMIN" }, "Novo nome da A");
    expect(renamed.name).toBe("Novo nome da A");
  });

  it("sair: remove o vínculo com a organização e com os workspaces dela", async () => {
    const ws = await db.workspace.create({ data: { organizationId: orgA, name: "WS saida" } });
    await db.workspaceMember.create({ data: { organizationId: orgA, workspaceId: ws.id, userId: membroId, role: "MEMBRO" } });
    await org.leaveOrganization(orgA, membroId);
    expect(await db.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: orgA, userId: membroId } } })).toBeNull();
    expect(await db.workspaceMember.count({ where: { organizationId: orgA, userId: membroId } })).toBe(0);
  });

  it("não deixa o último OWNER sair da organização", async () => {
    await expect(org.leaveOrganization(orgA, donaId)).rejects.toThrow(OrganizationError);
    await expect(org.leaveOrganization(orgA, donaId)).rejects.toMatchObject({ code: "LAST_OWNER" });
  });

  it("troca de organização ativa pela sessão só vale para vínculo da própria pessoa", async () => {
    const jwt = authOptions.callbacks!.jwt!;
    // Pessoa membro em orgB (criada por ela) e sem vínculo em orgA depois de sair.
    const token = await jwt({ token: { id: membroId } as never, user: undefined as never, trigger: "update", session: { organizationId: orgB } as never, account: null as never } as never);
    expect(token.organizationId).toBe(orgB);
    expect(token.organizationSlug).toBe(slugB);
    expect(token.role).toBe("OWNER");

    // Pedido para organização sem vínculo é ignorado.
    const stranger = await jwt({ token: { id: membroId, organizationId: orgB } as never, user: undefined as never, trigger: "update", session: { organizationId: "org-que-nao-existe" } as never, account: null as never } as never);
    expect(stranger.organizationId).toBe(orgB);
  });
});
