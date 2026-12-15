import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { getHomeSummary } from "@/lib/modules/home/service";

const DUE_FORMAT: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit" };

/** Tela inicial: o que é da pessoa hoje — tarefas, avisos e atalhos. */
export default async function HomePage({ params }: { params: { orgSlug: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const { orgSlug } = params;
  const summary = await getHomeSummary(session.user.organizationId, {
    userId: session.user.id,
    role: session.user.role,
  });
  const firstName = (session.user.name ?? session.user.email ?? "").split(" ")[0];
  const todayRaw = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const today = todayRaw.charAt(0).toUpperCase() + todayRaw.slice(1);
  const canCreateWorkflow = can(session.user.role, "list:create");

  const shortcuts = [
    { href: "#meu-trabalho", label: "Meu trabalho", count: summary.myTaskCount },
    { href: `/${orgSlug}/avisos`, label: "Avisos", count: summary.unreadCount },
    { href: `/${orgSlug}/forms`, label: "Formulários", count: null },
    ...(canCreateWorkflow ? [{ href: `/${orgSlug}/workspace`, label: "Novo workflow", count: null }] : []),
  ];

  return (
    <div className="trilheo-page mx-auto w-full max-w-4xl space-y-6 p-4">
      <header>
        <h1 className="trilheo-heading text-2xl font-semibold">Olá, {firstName}</h1>
        <p className="text-sm text-muted-foreground">{today}</p>
      </header>

      <nav aria-label="Atalhos" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {shortcuts.map((s) => (
          <Link
            key={s.label}
            href={s.href}
            className="rounded-lg border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/40 hover:bg-muted"
          >
            <span className="block text-sm font-medium">{s.label}</span>
            {s.count !== null && <span className="mt-1 block text-2xl font-semibold text-primary">{s.count}</span>}
          </Link>
        ))}
      </nav>

      <section id="meu-trabalho" aria-labelledby="meu-trabalho-titulo" className="space-y-3">
        <h2 id="meu-trabalho-titulo" className="text-sm font-semibold">
          Meu trabalho {summary.myTaskCount > 0 && <span className="font-normal text-muted-foreground">({summary.myTaskCount} aberta(s))</span>}
        </h2>
        {summary.myTasks.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            Nenhuma tarefa atribuída a você.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {summary.myTasks.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/${orgSlug}/workflows/${t.workflow.id}/task/${t.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {t.workflow.name} · {t.phase.name}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t.dueDate ? new Date(t.dueDate).toLocaleDateString("pt-BR", DUE_FORMAT) : "Sem prazo"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="avisos-titulo" className="space-y-3">
        <h2 id="avisos-titulo" className="text-sm font-semibold">
          Avisos não lidos {summary.unreadCount > 0 && <span className="font-normal text-muted-foreground">({summary.unreadCount})</span>}
        </h2>
        {summary.notifications.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            Nenhum aviso novo.
          </p>
        ) : (
          <ul className="space-y-2">
            {summary.notifications.map((n) => (
              <li key={n.id}>
                <Link
                  href={`/${orgSlug}/workflows/${n.workflowId}/task/${n.taskId}`}
                  className="block rounded-md border border-border bg-card px-4 py-2.5 text-sm hover:bg-muted"
                >
                  {n.message}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
