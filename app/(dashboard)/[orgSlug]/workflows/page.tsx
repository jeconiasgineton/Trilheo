import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { listWorkflows } from "@/lib/modules/workflow/service";
import { WorkflowsListClient } from "./workflows-list-client";

export default async function WorkflowsPage({ params }: { params: { orgSlug: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  const workflows = await listWorkflows(session.user.organizationId, {
    userId: session.user.id,
    role: session.user.role,
  });

  return (
    <WorkflowsListClient
      orgSlug={params.orgSlug}
      workflows={workflows}
      canManage={can(session.user.role, "workflow:manage")}
    />
  );
}
