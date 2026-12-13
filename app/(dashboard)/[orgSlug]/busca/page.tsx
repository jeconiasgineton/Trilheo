import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { parseSearchQuery, searchOrganization, SEARCH_MAX_CHARS } from "@/lib/modules/search";
import type { Role } from "@/lib/modules/permissions";

export const dynamic = "force-dynamic";

export default async function BuscaPage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { q?: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    redirect("/login");
  }
  const q = (searchParams.q ?? "").slice(0, SEARCH_MAX_CHARS);
  const terms = parseSearchQuery(q);
  const groups = await searchOrganization({
    organizationId: session.user.organizationId,
    orgSlug: params.orgSlug,
    role: session.user.role as Role,
    query: q,
  });
  const total = groups.reduce((sum, g) => sum + g.items.length, 0);

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="trilheo-heading text-2xl font-semibold">Busca</h1>
        <p className="text-sm text-muted-foreground">
          Procure tarefas, ideias, business cases e encerramentos pelo título ou pelo texto das lições.
        </p>
      </div>

      <form method="GET" role="search" className="flex gap-2">
        <label htmlFor="busca-q" className="sr-only">
          Buscar
        </label>
        <input
          id="busca-q"
          name="q"
          type="search"
          defaultValue={q}
          maxLength={SEARCH_MAX_CHARS}
          placeholder="Digite pelo menos 2 letras"
          className="flex-1 rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          autoFocus
        />
        <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Buscar
        </button>
      </form>

      {!terms && q.length > 0 && (
        <p className="text-sm text-muted-foreground">Digite pelo menos 2 caracteres para buscar.</p>
      )}
      {terms && total === 0 && (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          Nenhum resultado para &quot;{q}&quot;.
        </p>
      )}

      {groups.map((group) => (
        <section key={group.type} className="space-y-2">
          <h2 className="trilheo-heading text-sm font-semibold text-muted-foreground">
            {group.label} ({group.items.length})
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card shadow-sm">
            {group.items.map((item) => (
              <li key={`${group.type}-${item.id}`}>
                <Link href={item.href} className="block px-4 py-3 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="block font-medium">{item.title}</span>
                  <span className="block text-xs text-muted-foreground">{item.subtitle}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
