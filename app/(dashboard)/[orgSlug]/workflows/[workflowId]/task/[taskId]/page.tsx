import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { canViewTarget } from "@/lib/modules/workspace/access";
import { authOptions } from "@/lib/modules/auth";
import { listOrganizationMembers } from "@/lib/modules/auth/service";
import { getWorkflowSummary, WorkspaceError } from "@/lib/modules/workspace";
import { getTaskWithDetails, TaskError } from "@/lib/modules/task";
import { getTaskPipelineForList } from "@/lib/modules/phase/service";
import { listComments } from "@/lib/modules/comment/service";
import { listAttachments } from "@/lib/modules/attachment/service";
import { can } from "@/lib/modules/permissions";
import { describeCase, WorkflowError } from "@/lib/modules/workflow/service";
import { TaskDetailClient } from "./task-detail-client";

export default async function TaskDetailPage({
  params,
}: {
  params: { orgSlug: string; workflowId: string; taskId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const organizationId = session.user.organizationId;
  if (!(await canViewTarget(organizationId, { userId: session.user.id, role: session.user.role }, { taskId: params.taskId }))) {
    notFound();
  }

  let task;
  let list;
  let workflowView;
  try {
    [task, list, workflowView] = await Promise.all([
      getTaskWithDetails(organizationId, params.taskId),
      getWorkflowSummary(organizationId, params.workflowId),
      describeCase(organizationId, { userId: session.user.id, role: session.user.role }, params.taskId),
    ]);
  } catch (err) {
    if (
      (err instanceof TaskError || err instanceof WorkspaceError || err instanceof WorkflowError) &&
      err.code === "NOT_FOUND"
    ) {
      notFound();
    }
    throw err;
  }

  const [comments, attachments, members, pipeline] = await Promise.all([
    listComments(organizationId, "Task", params.taskId),
    listAttachments(organizationId, "Task", params.taskId),
    listOrganizationMembers(organizationId),
    getTaskPipelineForList(organizationId, params.workflowId),
  ]);

  return (
    <TaskDetailClient
      orgSlug={params.orgSlug}
      list={list}
      task={task}
      phases={pipeline.phases}
      initialComments={comments}
      initialAttachments={attachments}
      members={members.map((m) => m.user)}
      currentUserId={session.user.id}
      canUpdate={can(session.user.role, "task:update")}
      canAssign={can(session.user.role, "task:assign")}
      canModerateComments={can(session.user.role, "comment:delete")}
      canModerateAttachments={can(session.user.role, "attachment:delete")}
      workflowView={workflowView}
      currentPhaseForms={pipeline.phases.find((p) => p.id === task.phaseId)?.forms ?? []}
      currentPhaseDoneIds={workflowView.submissions
        .filter((s) => s.stageId === task.phaseId)
        .map((s) => s.templateId)}
    />
  );
}
