import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { getHomeSummary } from "@/lib/modules/home/service";
import { MyWorkList, type HomeTask } from "./home-client";

const TZ = "America/Sao_Paulo";
const WORKFLOW_COLORS = ["#2f5bd3", "#0f766e", "#b45309", "#7c3aed", "#be123c"];

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Tela inicial: o que é da pessoa hoje — tarefas, avisos, conclusões e workflows. */
export default async function HomePage({ params }: { params: { orgSlug: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const { orgSlug } = params;
  const summary = await getHomeSummary(session.user.organizationId, {
    userId: session.user.id,
    role: session.user.role,
  });

  const firstName = (session.user.name ?? session.user.email ?? "").split(" ")[0];
  const hour = Number(
    new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: TZ }).format(new Date()),
  );
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const rawDate = new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TZ,
  });
  const today = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);

  const myTasks: HomeTask[] = summary.myTasks.map((t) => ({
    id: t.id,
    title: t.title,
    identifier: t.identifier,
    priority: t.priority,
    dueDate: t.dueDate ? t.dueDate.toISOString() : null,
    phase: { name: t.phase.name, color: t.phase.color },
    createdBy: t.createdBy,
    workflow: { id: t.workflow.id, name: t.workflow.name },
    subtasksDone: t.subtasks.filter((s) => s.status === "done").length,
    subtasksTotal: t.subtasks.length,
  }));

  const summaryParts = [plural(summary.myTaskCount, "tarefa aberta", "tarefas abertas")];
  if (summary.overdueCount > 0) {
    summaryParts[0] += `, ${plural(summary.overdueCount, "vencida", "vencidas")}`;
  }
  const summaryLine = `Você tem ${summaryParts[0]} e ${plural(summary.unreadCount, "aviso não lido", "avisos não lidos")}.`;

  const maxDay = Math.max(1, ...summary.completedByDay.map((d) => d.count));
  const dayLetters = summary.completedByDay.map((d) =>
    new Date(d.date).toLocaleDateString("pt-BR", { weekday: "narrow", timeZone: TZ }).toUpperCase(),
  );

  return (
    <div className="trilheo-page mx-auto w-full max-w-6xl space-y-7 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{today}</p>
          <h1 className="trilheo-heading mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
            {greeting}, {firstName}.
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{summaryLine}</p>
        </div>
        <span className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground">
          Esta semana: {plural(summary.completedWeekCount, "concluída", "concluídas")}
        </span>
        <Link
          href={`/${orgSlug}/workspace`}
          className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          Abrir workspace
        </Link>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <section aria-labelledby="meu-trabalho-titulo" className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 id="meu-trabalho-titulo" className="text-base font-semibold">
              Meu trabalho
            </h2>
            <Link href={`/${orgSlug}/workspace`} className="text-sm font-medium text-primary hover:underline">
              Ver todas →
            </Link>
          </div>
          <MyWorkList orgSlug={orgSlug} tasks={myTasks} />
        </section>

        <div className="space-y-6">
          <section aria-labelledby="avisos-titulo" className="space-y-3 rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 id="avisos-titulo" className="text-base font-semibold">
                Avisos
              </h2>
              {summary.unreadCount > 0 && (
                <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">
                  {summary.unreadCount} novo(s)
                </span>
              )}
            </div>
            {summary.notifications.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">Nenhum aviso novo.</p>
            ) : (
              <ul className="divide-y divide-border">
                {summary.notifications.map((n) => (
                  <li key={n.id}>
                    <Link
                      href={`/${orgSlug}/workflows/${n.workflowId}/task/${n.taskId}`}
                      className="flex gap-3 py-3 text-sm transition-colors hover:text-primary"
                    >
                      <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                      <span className="min-w-0">
                        <span className="block">{n.message}</span>
                        <span className="block text-xs text-muted-foreground">
                          {new Date(n.createdAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ })}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="concluidas-titulo" className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="concluidas-titulo" className="text-base font-semibold">
                Concluídas
              </h2>
              <span className="text-xs text-muted-foreground">últimos 7 dias · {summary.completedWeekCount}</span>
            </div>
            {summary.completedWeekCount === 0 ? (
              <p className="flex h-24 items-center text-sm text-muted-foreground">Nenhuma tarefa concluída nos últimos 7 dias.</p>
            ) : (
            <>
            <div role="img" aria-label={`Tarefas concluídas por dia: ${summary.completedByDay.map((d) => d.count).join(", ")}`} className="flex h-24 items-end gap-2">
              {summary.completedByDay.map((d, i) => {
                const isToday = i === summary.completedByDay.length - 1;
                const height = d.count === 0 ? 6 : Math.max(12, Math.round((d.count / maxDay) * 100));
                return (
                  <span
                    key={d.date}
                    className={`flex-1 rounded-md ${isToday ? "bg-primary" : "bg-primary/25"}`}
                    style={{ height: `${height}%` }}
                  />
                );
              })}
            </div>
            <div className="flex justify-between text-xs text-muted-foreground" aria-hidden="true">
              {dayLetters.map((letter, i) => (
                <span key={`${letter}-${i}`} className="flex-1 text-center">
                  {letter}
                </span>
              ))}
            </div>
            </>
            )}
          </section>
        </div>
      </div>

      <section aria-labelledby="workflows-titulo" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="workflows-titulo" className="text-base font-semibold">
            Workflows
          </h2>
          <Link href={`/${orgSlug}/workspace`} className="text-sm font-medium text-primary hover:underline">
            Ver todos
          </Link>
        </div>
        {summary.workflows.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            Nenhum workflow visível para você ainda.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {summary.workflows.map((w, i) => (
              <Link
                key={w.id}
                href={`/${orgSlug}/workflows/${w.id}`}
                className="block rounded-xl border border-border bg-card p-5 shadow-sm transition-shadow hover:shadow-md"
                style={{ borderTop: `4px solid ${WORKFLOW_COLORS[i % WORKFLOW_COLORS.length]}` }}
              >
                <p className="font-semibold">{w.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">{plural(w.open, "tarefa aberta", "tarefas abertas")}</p>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${w.progress}%`, backgroundColor: WORKFLOW_COLORS[i % WORKFLOW_COLORS.length] }}
                  />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{w.progress}% concluído</p>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
