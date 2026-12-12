import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as access from "@/lib/modules/access/service";
import { AccessError } from "@/lib/modules/access/service";
import * as forms from "@/lib/modules/forms/service";
import { FormError } from "@/lib/modules/forms/service";
import type { Role } from "@/lib/modules/permissions";

/**
 * Áreas, grupos e visibilidade de formulários — integração real contra Postgres.
 * Cenário: Matriz (raiz) → Filial A, Filial B e Sub (filha da Matriz).
 * Regras: formulário só para grupos liberados e da mesma área; Corporativo
 * libera de qualquer área; subárea não herda da área pai; gestor vê tudo.
 */
describe("Áreas, grupos e visibilidade de formulários", () => {
  const suffix = Date.now();
  let org: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let otherOrg: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let matrizId: string;
  let filialAId: string;
  let filialBId: string;
  let subId: string;
  let grupoAId: string;
  let grupoBId: string;
  let grupoSubId: string;
  let gestorId: string;
  let membroAId: string;
  let membroBId: string;
  let membroABId: string;
  let semGrupoId: string;
  let formAId: string;
  let formCorpId: string;
  let formMatrizId: string;
  let outraOrgGroupId: string;

  const userIds: string[] = [];

  async function makeMember(email: string, role: Role) {
    const user = await db.user.create({ data: { email, passwordHash: "x", name: email.split("@")[0] } });
    await db.organizationMember.create({ data: { organizationId: org.organization.id, userId: user.id, role } });
    userIds.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    org = await createOrganizationWithOwner({
      organizationName: `Visibilidade ${suffix}`,
      name: "Owner",
      email: `vis-owner-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    otherOrg = await createOrganizationWithOwner({
      organizationName: `Visibilidade Outra ${suffix}`,
      name: "Owner Outra",
      email: `vis-outra-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    const orgId = org.organization.id;

    matrizId = (await access.createArea(orgId, { name: "Matriz" })).id;
    filialAId = (await access.createArea(orgId, { name: "Filial A", parentId: matrizId })).id;
    filialBId = (await access.createArea(orgId, { name: "Filial B", parentId: matrizId })).id;
    subId = (await access.createArea(orgId, { name: "Sub", parentId: matrizId })).id;

    grupoAId = (await access.createGroup(orgId, { name: "Grupo A", areaId: filialAId })).id;
    grupoBId = (await access.createGroup(orgId, { name: "Grupo B", areaId: filialBId })).id;
    grupoSubId = (await access.createGroup(orgId, { name: "Grupo Sub", areaId: subId })).id;

    gestorId = await makeMember(`vis-gestor-${suffix}@test.local`, "GESTOR");
    membroAId = await makeMember(`vis-a-${suffix}@test.local`, "MEMBRO");
    membroBId = await makeMember(`vis-b-${suffix}@test.local`, "MEMBRO");
    membroABId = await makeMember(`vis-ab-${suffix}@test.local`, "MEMBRO");
    semGrupoId = await makeMember(`vis-nenhum-${suffix}@test.local`, "MEMBRO");

    await access.addGroupMember(orgId, grupoAId, membroAId);
    await access.addGroupMember(orgId, grupoBId, membroBId);
    await access.addGroupMember(orgId, grupoAId, membroABId);
    await access.addGroupMember(orgId, grupoBId, membroABId);

    const otherGroup = await access.createArea(otherOrg.organization.id, { name: "Outra área" });
    outraOrgGroupId = (
      await access.createGroup(otherOrg.organization.id, { name: "Grupo de outra org", areaId: otherGroup.id })
    ).id;

    const formA = await forms.createTemplate(orgId, org.user.id, { title: "Formulário da Filial A" });
    formAId = formA.id;
    await forms.setTemplateAccess(orgId, {
      templateId: formAId,
      areaId: filialAId,
      isCorporate: false,
      groupIds: [grupoAId],
    });

    const formCorp = await forms.createTemplate(orgId, org.user.id, { title: "Corporativo" });
    formCorpId = formCorp.id;
    await forms.setTemplateAccess(orgId, {
      templateId: formCorpId,
      areaId: matrizId,
      isCorporate: true,
      groupIds: [grupoBId],
    });

    const formMatriz = await forms.createTemplate(orgId, org.user.id, { title: "Matriz" });
    formMatrizId = formMatriz.id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({
      where: { id: { in: [org.organization.id, otherOrg.organization.id] } },
    });
    await db.user.deleteMany({ where: { id: { in: [...userIds, org.user.id, otherOrg.user.id] } } });
  });

  const viewerOf = (userId: string, role: Role = "MEMBRO") => ({ userId, role });
  const visibleTitles = async (userId: string, role?: Role) =>
    (await forms.listTemplates(org.organization.id, viewerOf(userId, role))).map((t) => t.title).sort();

  it("gestor vê todos os formulários, sem restrição de grupo ou área", async () => {
    expect(await visibleTitles(gestorId, "GESTOR")).toEqual(["Corporativo", "Formulário da Filial A", "Matriz"]);
  });

  it("membro vê só formulário liberado a um grupo seu, da mesma área", async () => {
    expect(await visibleTitles(membroAId)).toEqual(["Formulário da Filial A"]);
  });

  it("membro de outra filial não vê o formulário da Filial A", async () => {
    expect(await visibleTitles(membroBId)).toEqual(["Corporativo"]);
  });

  it("formulário Corporativo libera grupos de qualquer área", async () => {
    expect(await visibleTitles(membroBId)).toContain("Corporativo");
  });

  it("membro em vários grupos vê a união do que cada grupo libera", async () => {
    expect(await visibleTitles(membroABId)).toEqual(["Corporativo", "Formulário da Filial A"]);
  });

  it("membro sem grupo não vê nenhum formulário, nem os corporativos", async () => {
    expect(await visibleTitles(semGrupoId)).toEqual([]);
  });

  it("formulário sem liberação a nenhum grupo fica invisível para membros", async () => {
    const visible = await forms.visibleTemplateIds(org.organization.id, viewerOf(membroAId));
    expect(visible).not.toContain(formMatrizId);
  });

  it("subárea não herda acesso da área pai: grupo da Matriz não libera formulário da Filial", async () => {
    await expect(
      forms.setTemplateAccess(org.organization.id, {
        templateId: formMatrizId,
        areaId: matrizId,
        isCorporate: false,
        groupIds: [grupoSubId],
      }),
    ).rejects.toMatchObject({ code: "AREA_MISMATCH" });
  });

  it("não é possível liberar a grupo de outra área sem marcar Corporativo", async () => {
    await expect(
      forms.setTemplateAccess(org.organization.id, {
        templateId: formAId,
        areaId: filialAId,
        isCorporate: false,
        groupIds: [grupoBId],
      }),
    ).rejects.toBeInstanceOf(FormError);
  });

  it("membro não consegue abrir nem enviar coleta em formulário que não vê", async () => {
    await expect(
      forms.getVisibleTemplateWithFields(org.organization.id, viewerOf(membroAId), formCorpId),
    ).rejects.toBeInstanceOf(FormError);
    await expect(
      forms.assertTemplateVisible(org.organization.id, viewerOf(membroAId), formCorpId),
    ).rejects.toBeInstanceOf(FormError);
    await expect(
      forms.assertTemplateVisible(org.organization.id, viewerOf(membroAId), formAId),
    ).resolves.toBeUndefined();
  });

  it("trocar a área do formulário para outra filial tira o acesso de quem não tem grupo nela", async () => {
    const orgId = org.organization.id;
    const tmp = await forms.createTemplate(orgId, org.user.id, { title: "Temporário" });
    await forms.setTemplateAccess(orgId, {
      templateId: tmp.id,
      areaId: filialAId,
      isCorporate: false,
      groupIds: [grupoAId],
    });
    expect(await visibleTitles(membroAId)).toContain("Temporário");

    await forms.setTemplateAccess(orgId, {
      templateId: tmp.id,
      areaId: filialBId,
      isCorporate: false,
      groupIds: [grupoBId],
    });
    expect(await visibleTitles(membroAId)).not.toContain("Temporário");
    expect(await visibleTitles(membroBId)).toContain("Temporário");
  });

  it("removido do grupo, o membro perde o acesso aos formulários dele", async () => {
    await access.removeGroupMember(org.organization.id, grupoAId, membroAId);
    expect(await visibleTitles(membroAId)).toEqual([]);
    await access.addGroupMember(org.organization.id, grupoAId, membroAId);
  });

  it("sair da organização remove as participações em grupos", async () => {
    const tempId = await makeMember(`vis-saiu-${suffix}@test.local`, "MEMBRO");
    await access.addGroupMember(org.organization.id, grupoAId, tempId);
    await access.removeUserFromGroups(org.organization.id, tempId);
    expect(await access.getViewerGroups(org.organization.id, tempId)).toEqual([]);
  });

  it("não adiciona a grupo quem não é membro da organização", async () => {
    const forasteiro = await db.user.create({
      data: { email: `vis-forasteiro-${suffix}@test.local`, passwordHash: "x", name: "Forasteiro" },
    });
    userIds.push(forasteiro.id);
    await expect(access.addGroupMember(org.organization.id, grupoAId, forasteiro.id)).rejects.toMatchObject({
      code: "INVALID_MEMBER",
    });
  });

  it("isolamento: não liga formulário a grupo de outra organização", async () => {
    await expect(
      forms.setTemplateAccess(org.organization.id, {
        templateId: formAId,
        areaId: filialAId,
        isCorporate: false,
        groupIds: [outraOrgGroupId],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("não cria grupo em área de outra organização", async () => {
    const areaOutra = await db.area.findFirst({ where: { organizationId: otherOrg.organization.id } });
    await expect(
      access.createGroup(org.organization.id, { name: "Invasor", areaId: areaOutra!.id }),
    ).rejects.toBeInstanceOf(AccessError);
  });

  it("não cria subárea dentro da área de outra organização", async () => {
    const areaOutra = await db.area.findFirst({ where: { organizationId: otherOrg.organization.id } });
    await expect(
      access.createArea(org.organization.id, { name: "Invasora", parentId: areaOutra!.id }),
    ).rejects.toBeInstanceOf(AccessError);
  });

  it("área não pode virar ancestral de si mesma", async () => {
    await expect(
      access.updateArea(org.organization.id, { id: matrizId, parentId: filialAId }),
    ).rejects.toMatchObject({ code: "CYCLE" });
  });

  it("não exclui área que tem subáreas, grupos ou formulários", async () => {
    await expect(access.deleteArea(org.organization.id, matrizId)).rejects.toMatchObject({ code: "IN_USE" });
  });
});
