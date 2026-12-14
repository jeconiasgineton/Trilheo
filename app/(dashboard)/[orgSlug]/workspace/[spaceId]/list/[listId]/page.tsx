import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { listOrganizationMembers } from "@/lib/modules/auth/service";
import { getWorkflowSummary, WorkspaceError } from "@/lib/modules/workspace";
import { listTasksByStatus } from "@/lib/modules/task";
import { getTaskPipelineForList } from "@/lib/modules/phase/service";
import { can } from "@/lib/modules/permissions";
import { TaskBoardClient } from "./task-board-client";
import { getProjectClosure } from "@/lib/modules/knowledge/service";
import { can as canDo } from "@/lib/modules/permissions";

export default async function ListBoardPage({
  params,
}: {
  params: { orgSlug: string; spaceId: string; workflowId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  let list;
  try {
    list = await getWorkflowSummary(session.user.organizationId, params.workflowId);
  } catch (err) {
    if (err instanceof WorkspaceError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  const [tasks, pipeline, members, closureRaw] = await Promise.all([
    listTasksByStatus(session.user.organizationId, params.workflowId),
    getTaskPipelineForList(session.user.organizationId, params.workflowId),
    listOrganizationMembers(session.user.organizationId),
    getProjectClosure(session.user.organizationId, params.workflowId),
  ]);

  const closure =
    closureRaw.isProject && closureRaw.businessCase
      ? {
          businessCaseTitle: closureRaw.businessCase.title,
          total: closureRaw.total,
          done: closureRaw.done,
          concluded: closureRaw.concluded,
          retrospective: closureRaw.retrospective
            ? {
                outcome: closureRaw.retrospective.outcome,
                problemType: closureRaw.retrospective.problemType,
                whatWorked: closureRaw.retrospective.whatWorked,
                whatDidnt: closureRaw.retrospective.whatDidnt,
                replicate: closureRaw.retrospective.replicate,
                closedAt: closureRaw.retrospective.closedAt.toISOString(),
                closedByName: closureRaw.retrospective.closedBy?.name ?? closureRaw.retrospective.closedBy?.email ?? null,
              }
            : null,
        }
      : null;

  return (
    <TaskBoardClient
      orgSlug={params.orgSlug}
      spaceId={params.spaceId}
      list={list}
      initialTasks={tasks}
      phases={pipeline.phases}
      canManagePhases={can(session.user.role, "list:update")}
      members={members.map((m) => m.user)}
      currentUserId={session.user.id}
      canCreate={can(session.user.role, "task:create")}
      canDelete={can(session.user.role, "task:delete")}
      canAssign={can(session.user.role, "task:assign")}
      canExport={can(session.user.role, "export:data")}
      closure={closure}
      canCloseProject={canDo(session.user.role, "project:close")}
    />
  );
}
