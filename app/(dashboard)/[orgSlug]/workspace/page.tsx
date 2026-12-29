import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { getWorkspaceOverview, type OverviewAttention, type OverviewSpace } from "@/lib/modules/workspace/overview";
import { getWorkspaceMembersPanel } from "@/lib/modules/workspace/members";
import { can } from "@/lib/modules/permissions";
import { WorkspaceOverviewClient, type OverviewViewModel } from "./overview-client";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "agora", "há 18 min", "há 2 h", "há 4 dias" — formatado no servidor para não divergir na hidratação. */
function relativeUpdate(iso: string | null, now: number): string {
  if (!iso) return "sem atividade";
  const diff = now - new Date(iso).getTime();
  if (diff < MINUTE) return "atualizado agora";
  if (diff < HOUR) return `atualizado há ${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `atualizado há ${Math.floor(diff / HOUR)} h`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? "atualizado ontem" : `atualizado há ${days} dias`;
}

function toSpace(s: OverviewSpace, now: number) {
  return {
    ...s,
    lastUpdateLabel: relativeUpdate(s.lastUpdate, now),
  };
}

function toAttention(a: OverviewAttention, orgSlug: string) {
  return {
    taskId: a.taskId,
    title: a.title,
    spaceName: a.spaceName,
    href: `/${orgSlug}/workflows/${a.workflowId}/task/${a.taskId}`,
    kind: a.kind,
    dueLabel:
      a.kind === "today"
        ? "Hoje"
        : a.daysLate === 1
          ? "Atrasada há 1 dia"
          : `Atrasada há ${a.daysLate} dias`,
  };
}

export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { ws?: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  const now = Date.now();
  const overview = await getWorkspaceOverview(session.user.organizationId, {
    userId: session.user.id,
    role: session.user.role,
  });

  // Um workspace por vez: o escolhido no painel (?ws=); sem escolha válida, o primeiro.
  const selectedId = overview.workspaces.some((w) => w.id === searchParams.ws)
    ? searchParams.ws
    : overview.workspaces[0]?.id;

  const model: OverviewViewModel = {
    workspaces: overview.workspaces
      .filter((w) => w.id === selectedId)
      .map((w) => ({
        id: w.id,
        name: w.name,
        late: w.spaces.reduce((n, s) => n + s.late, 0),
        spaces: w.spaces.map((s) => toSpace(s, now)),
      })),
    totals: overview.totals,
    attention: overview.attention.map((a) => toAttention(a, params.orgSlug)),
  };

  const panel = selectedId
    ? await getWorkspaceMembersPanel(session.user.organizationId, selectedId, {
        userId: session.user.id,
        role: session.user.role,
      })
    : null;

  return (
    <WorkspaceOverviewClient
      orgSlug={params.orgSlug}
      role={session.user.role}
      model={model}
      panel={panel}
      canCreateWorkspace={can(session.user.role, "workspace:create")}
      canCreateSpace={can(session.user.role, "space:create")}
    />
  );
}
