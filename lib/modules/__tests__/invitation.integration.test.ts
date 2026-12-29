import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import { consumeEmailVerification, issueEmailVerification } from "@/lib/modules/auth/verification";
import * as inv from "@/lib/modules/invitation/service";
import { InvitationError } from "@/lib/modules/invitation/service";

/** Convite por e-mail: qualquer membro convida, o convidado entra como convidado e confirma o e-mail. */
describe("Convites por e-mail (integração)", () => {
  const suffix = Date.now();
  const ownerEmail = `inv-owner-${suffix}@test.local`;
  const membroEmail = `inv-membro-${suffix}@test.local`;
  const convidadoEmail = `inv-novo-${suffix}@test.local`;
  const outroEmail = `inv-outro-${suffix}@test.local`;
  let orgId: string;
  let ownerId: string;
  let membroId: string;

  const membro = () => ({ userId: membroId, role: "MEMBRO" as const });
  const owner = () => ({ userId: ownerId, role: "OWNER" as const });

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `Convites ${suffix}`, name: "Dona", email: ownerEmail, password: "senhaSegura123" });
    orgId = org.organization.id;
    ownerId = org.user.id;
    const m = await db.user.create({ data: { email: membroEmail, name: "Membro", passwordHash: "x" } });
    membroId = m.id;
    await db.organizationMember.create({ data: { organizationId: orgId, userId: membroId, role: "MEMBRO" } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email: { in: [ownerEmail, membroEmail, convidadoEmail, outroEmail] } } });
  });

  it("qualquer membro cria convite; o token guarda só o hash e nenhuma conta é criada", async () => {
    const created = await inv.createInvitation(orgId, membro(), convidadoEmail);
    expect(created.token.length).toBeGreaterThan(20);
    const row = await db.invitation.findFirstOrThrow({ where: { organizationId: orgId, email: convidadoEmail, acceptedAt: null } });
    expect(row.tokenHash).not.toBe(created.token);
    expect(row.invitedById).toBe(membroId);
    expect(await db.user.findUnique({ where: { email: convidadoEmail } })).toBeNull();
  });

  it("novo convite para o mesmo e-mail revoga o pendente anterior", async () => {
    await inv.createInvitation(orgId, owner(), convidadoEmail);
    const pending = await db.invitation.findMany({ where: { organizationId: orgId, email: convidadoEmail, acceptedAt: null, revokedAt: null } });
    expect(pending).toHaveLength(1);
  });

  it("quem já é membro não recebe convite", async () => {
    await expect(inv.createInvitation(orgId, owner(), membroEmail)).rejects.toThrow(InvitationError);
  });

  it("status do link: válido, cancelado, vencido, usado ou inválido", async () => {
    const created = await inv.createInvitation(orgId, owner(), outroEmail);
    expect((await inv.findInvitationByToken(created.token)).status).toBe("valid");
    expect((await inv.findInvitationByToken("token-que-nao-existe-123456")).status).toBe("invalid");

    await db.invitation.updateMany({ where: { organizationId: orgId, email: outroEmail, acceptedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await inv.findInvitationByToken(created.token)).status).toBe("expired");

    await db.invitation.updateMany({ where: { organizationId: orgId, email: outroEmail }, data: { expiresAt: new Date(Date.now() + 86_400_000), revokedAt: new Date() } });
    expect((await inv.findInvitationByToken(created.token)).status).toBe("revoked");
  });

  it("cadastro por convite cria a conta como CONVIDADO, com e-mail ainda não confirmado", async () => {
    const created = await inv.createInvitation(orgId, owner(), convidadoEmail);
    const { user, organizationSlug } = await inv.signupViaInvitation({ token: created.token, name: "Ana Nova", password: "senhaSegura123" });
    expect(organizationSlug).toBeTruthy();
    const membership = await db.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: orgId, userId: user.id } } });
    expect(membership.role).toBe("CONVIDADO");
    const account = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(account.emailVerifiedAt).toBeNull();
    expect((await inv.findInvitationByToken(created.token)).status).toBe("used");
    await expect(inv.signupViaInvitation({ token: created.token, name: "Outra", password: "senhaSegura123" })).rejects.toThrow("já foi aceito");
  });

  it("aceite exige o e-mail convidado e não se repete", async () => {
    const created = await inv.createInvitation(orgId, owner(), outroEmail);
    await expect(inv.acceptInvitation(created.token, { userId: membroId, email: membroEmail })).rejects.toThrow("outro e-mail");
    // Conta do e-mail convidado, existente (cria direto só para o teste de aceite).
    const invited = await db.user.create({ data: { email: outroEmail, name: "Outro", passwordHash: "x" } });
    await inv.acceptInvitation(created.token, { userId: invited.id, email: outroEmail });
    const membership = await db.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: orgId, userId: invited.id } } });
    expect(membership.role).toBe("CONVIDADO");
    await expect(inv.acceptInvitation(created.token, { userId: invited.id, email: outroEmail })).rejects.toThrow("já foi aceito");
  });

  it("só quem convidou revoga o próprio convite; outro MEMBRO não revoga", async () => {
    const created = await inv.createInvitation(orgId, membro(), `inv-revoga-${suffix}@test.local`);
    const row = await db.invitation.findFirstOrThrow({ where: { organizationId: orgId, tokenHash: { not: "" }, email: `inv-revoga-${suffix}@test.local` } });
    const outsider = await db.user.create({ data: { email: `inv-fora-${suffix}@test.local`, name: "Fora", passwordHash: "x" } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: outsider.id, role: "MEMBRO" } });
    await expect(inv.revokeInvitation(orgId, { userId: outsider.id, role: "MEMBRO" }, row.id)).rejects.toThrow();
    await inv.revokeInvitation(orgId, membro(), row.id);
    expect((await inv.findInvitationByToken(created.token)).status).toBe("revoked");
    await db.user.delete({ where: { id: outsider.id } });
  });
});

/** Confirmação de e-mail: o link vale uma vez e vence em 24 horas. */
describe("Confirmação de e-mail (integração)", () => {
  const suffix = Date.now();
  const email = `verif-${suffix}@test.local`;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    const org = await createOrganizationWithOwner({ organizationName: `Verif ${suffix}`, name: "Ana", email, password: "senhaSegura123" });
    orgId = org.organization.id;
    userId = org.user.id;
    await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: null } });
  });

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { email } });
  });

  it("token válido confirma o e-mail e não serve de novo", async () => {
    const token = await issueEmailVerification(userId);
    expect((await consumeEmailVerification(token)).ok).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).emailVerifiedAt).not.toBeNull();
    expect(await consumeEmailVerification(token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("token vencido é recusado", async () => {
    await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: null } });
    const token = await issueEmailVerification(userId);
    await db.user.update({ where: { id: userId }, data: { emailVerifyExpiresAt: new Date(Date.now() - 1000) } });
    expect(await consumeEmailVerification(token)).toEqual({ ok: false, reason: "expired" });
  });
});
