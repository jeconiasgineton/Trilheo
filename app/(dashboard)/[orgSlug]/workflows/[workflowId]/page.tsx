import { getServerSession } from "next-auth";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canViewTarget } from "@/lib/modules/workspace/access";
import { authOptions } from "@/lib/modules/auth";
import { listOrganizationMembers } from "@/lib/modules/auth/service";
import { getWorkflowSummary, WorkspaceError } from "@/lib/modules/workspace";
import { listTasksByStatus } from "@/lib/modules/task";
import { getTaskPipelineForList } from "@/lib/modules/phase/service";
import { getBoard, WorkflowError } from "@/lib/modules/workflow/service";
import { can } from "@/lib/modules/permissions";
import { getProjectClosure } from "@/lib/modules/knowledge/service";
import { can as canDo } from "@/lib/modules/permissions";
import { TaskBoardClient } from "./task-board-client";

/** Página do workflow: quadro de tarefas (Kanban, Lista, Gantt, Calendário), avisos e configuração. */
export default async function WorkflowPage({ params }: { params: { orgSlug: string; workflowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const viewer = { userId: session.user.id, role: session.user.role };
  const orgId = session.user.organizationId;
  // Quem não vê o workspace do workflow recebe 404 (mesma resposta de "não existe").
  if (!(await canViewTarget(orgId, viewer, { workflowId: params.workflowId }))) notFound();

  let workflow;
  let board;
  try {
    workflow = await getWorkflowSummary(orgId, params.workflowId);
    board = await getBoard(orgId, viewer, params.workflowId);
  } catch (err) {
    if ((err instanceof WorkspaceError || err instanceof WorkflowError) && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  const [tasks, pipeline, members, closureRaw] = await Promise.all([
    listTasksByStatus(orgId, params.workflowId),
    getTaskPipelineForList(orgId, params.workflowId),
    listOrganizationMembers(orgId),
    getProjectClosure(orgId, params.workflowId),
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
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link href={`/${params.orgSlug}/workspace`} className="text-sm text-muted-foreground hover:underline">
          ← Workspace
        </Link>
        {can(session.user.role, "workflow:manage") && (
          <Link href={`/${params.orgSlug}/workflows/${params.workflowId}/config`} className="text-sm text-primary hover:underline">
            Configurar
          </Link>
        )}
      </div>

      {board.notifications.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-3">
          <h2 className="text-sm font-semibold">
            Avisos{" "}
            {board.unreadCount > 0 && (
              <span className="ml-1 rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground">
                {board.unreadCount} novo(s)
              </span>
            )}
          </h2>
          <ul className="space-y-1 text-xs">
            {board.notifications.map((n) => (
              <li key={n.id} className={n.read ? "text-muted-foreground" : "font-medium"}>
                <Link href={`/${params.orgSlug}/workflows/${params.workflowId}/task/${n.task.id}`} className="hover:underline">
                  {n.message}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <TaskBoardClient
        orgSlug={params.orgSlug}
        list={workflow}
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
    </div>
  );
}
