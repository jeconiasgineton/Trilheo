import { getServerSession } from "next-auth";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { getBoard, WorkflowError } from "@/lib/modules/workflow/service";
import { BoardClient } from "./board-client";

export default async function WorkflowBoardPage({
  params,
}: {
  params: { orgSlug: string; workflowId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const viewer = { userId: session.user.id, role: session.user.role };

  let data;
  try {
    data = await getBoard(session.user.organizationId, viewer, params.workflowId);
  } catch (err) {
    if (err instanceof WorkflowError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  return (
    <div className="trilheo-page space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <Link href={`/${params.orgSlug}/workflows`} className="text-sm text-muted-foreground hover:underline">
          ← Workflows
        </Link>
        {can(session.user.role, "workflow:manage") && (
          <Link href={`/${params.orgSlug}/workflows/${params.workflowId}/config`} className="text-sm text-primary hover:underline">
            Configurar
          </Link>
        )}
      </div>
      <h1 className="trilheo-heading text-xl font-semibold sm:text-2xl">{data.workflow.name}</h1>
      <BoardClient
        orgSlug={params.orgSlug}
        workflowId={params.workflowId}
        stages={data.stages}
        completedCount={data.completedCount}
        notifications={data.notifications.map((n) => ({
          id: n.id,
          message: n.message,
          createdAt: n.createdAt,
          caseId: n.case.id,
          identifier: n.case.identifier,
          read: n.read,
        }))}
        unreadCount={data.unreadCount}
        canSubmit={can(session.user.role, "form:submit")}
      />
    </div>
  );
}
