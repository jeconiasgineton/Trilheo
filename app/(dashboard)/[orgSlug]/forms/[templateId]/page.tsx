import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import {
  getVisibleTemplateWithFields,
  listSubmissions,
  submissionScopeFor,
  FormError,
} from "@/lib/modules/forms/service";
import { listAreas, listGroups } from "@/lib/modules/access/service";
import { can } from "@/lib/modules/permissions";
import { TemplateBuilderClient } from "./template-builder-client";

export default async function FormTemplatePage({
  params,
}: {
  params: { orgSlug: string; templateId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const organizationId = session.user.organizationId;

  let template;
  try {
    template = await getVisibleTemplateWithFields(
      organizationId,
      { userId: session.user.id, role: session.user.role },
      params.templateId,
    );
  } catch (err) {
    if (err instanceof FormError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  const [areas, groups] = await Promise.all([listAreas(organizationId), listGroups(organizationId)]);

  const submissions = await listSubmissions(
    organizationId,
    params.templateId,
    submissionScopeFor(session.user.role, session.user.id),
  );

  return (
    <TemplateBuilderClient
      orgSlug={params.orgSlug}
      template={template}
      submissions={submissions}
      canManage={can(session.user.role, "form:manage")}
      areas={areas.map((a) => ({ id: a.id, name: a.name }))}
      groups={groups.map((g) => ({ id: g.id, name: g.name, areaId: g.areaId, areaName: g.area.name }))}
    />
  );
}
