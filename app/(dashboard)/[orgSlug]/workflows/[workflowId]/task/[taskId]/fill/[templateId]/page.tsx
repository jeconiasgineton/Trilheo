import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { FormError, getVisibleTemplateWithFields } from "@/lib/modules/forms/service";
import { CaseFillClient } from "./case-fill-client";

export default async function CaseFillPage({
  params,
}: {
  params: { orgSlug: string; workflowId: string; taskId: string; templateId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  let template;
  try {
    template = await getVisibleTemplateWithFields(
      session.user.organizationId,
      { userId: session.user.id, role: session.user.role },
      params.templateId,
    );
  } catch (err) {
    if (err instanceof FormError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  return (
    <CaseFillClient
      orgSlug={params.orgSlug}
      workflowId={params.workflowId}
      taskId={params.taskId}
      template={template}
      queueOwner={`${session.user.organizationId}:${session.user.id}`}
    />
  );
}
