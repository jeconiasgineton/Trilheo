import type { ReactNode } from "react";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { getLocale } from "@/lib/i18n/get-locale";
import { getTranslator } from "@/lib/i18n/translate";
import { LocaleSwitcher } from "@/components/shared/locale-switcher";
import { can } from "@/lib/modules/permissions";
import { countUnreadNotifications } from "@/lib/modules/notification/service";
import { SignOutButton } from "./sign-out-button";

/**
 * `middleware.ts` já bloqueia requisições sem sessão para tudo fora
 * de /login, /signup e /api/auth, mas repetimos a checagem aqui
 * (defesa em profundidade, mesmo padrão usado nas server actions) e
 * é o único lugar com acesso direto à sessão para montar o header
 * com a navegação principal.
 *
 * Os links usam `session.user.organizationSlug` (nunca um slug vindo
 * da URL) — consistente com o isolamento multi-tenant da camada de
 * UI (ver [orgSlug]/layout.tsx).
 */
export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    redirect("/login");
  }

  const orgSlug = session.user.organizationSlug;
  const t = getTranslator(getLocale());
  const displayName = session.user.name ?? session.user.email ?? "";
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?";
  const unreadCount = await countUnreadNotifications(session.user.organizationId, session.user.id);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 flex flex-wrap items-center gap-3 border-b border-border bg-card/95 px-4 py-3 shadow-sm backdrop-blur lg:flex-nowrap lg:gap-6 lg:px-6">
        <Link href={`/${orgSlug}`} className="shrink-0 text-lg font-bold tracking-tight text-foreground">
          Trilheo
        </Link>
        <nav
          aria-label="Principal"
          className="trilheo-nav order-3 flex w-full min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-sm font-medium text-muted-foreground lg:order-none lg:w-auto"
        >
          <Link href={`/${orgSlug}`} className="shrink-0 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            Início
          </Link>
          <Link href={`/${orgSlug}/workspace`} className="shrink-0 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            {t("nav.workspace")}
          </Link>
          <Link href={`/${orgSlug}/innovation`} className="shrink-0 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            {t("nav.innovation")}
          </Link>
          <Link href={`/${orgSlug}/forms`} className="shrink-0 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            {t("nav.forms")}
          </Link>
          <Link href={`/${orgSlug}/knowledge`} className="shrink-0 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            Conhecimento
          </Link>
          <Link href={`/${orgSlug}/avisos`} className="flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground">
            Avisos
            {unreadCount > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </Link>
        </nav>
        <div className="relative shrink-0 text-sm font-medium text-muted-foreground">
        <details className="group relative">
          <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md px-2.5 py-1.5 transition-colors duration-fast hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
            Mais <span aria-hidden="true" className="text-xs">▾</span>
          </summary>
          <div className="absolute left-0 top-full z-50 mt-2 w-56 rounded-lg border border-border bg-card p-1.5 shadow-raised">
            <Link href={`/${orgSlug}/settings/members`} className="block rounded-md px-3 py-2 hover:bg-muted hover:text-foreground">
              {t("nav.members")}
            </Link>
            {can(session.user.role, "group:manage") && (
              <Link href={`/${orgSlug}/settings/access`} className="block rounded-md px-3 py-2 hover:bg-muted hover:text-foreground">
                Áreas e grupos
              </Link>
            )}
            {can(session.user.role, "apikey:manage") && (
              <Link href={`/${orgSlug}/settings/integracoes`} className="block rounded-md px-3 py-2 hover:bg-muted hover:text-foreground">
                Integrações
              </Link>
            )}
            {can(session.user.role, "billing:manage") && (
              <Link href={`/${orgSlug}/settings/billing`} className="block rounded-md px-3 py-2 hover:bg-muted hover:text-foreground">
                Billing
              </Link>
            )}
          </div>
        </details>
        </div>
        <div className="ml-auto flex items-center gap-3 text-sm text-muted-foreground">
          <form action={`/${orgSlug}/busca`} method="GET" role="search">
            <label htmlFor="busca-header" className="sr-only">
              Buscar no Trilheo
            </label>
            <input
              id="busca-header"
              name="q"
              type="search"
              placeholder="Buscar"
              maxLength={100}
              className="w-28 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm sm:w-40 lg:w-56"
            />
          </form>
          <details className="group relative">
            <summary
              aria-label={`Conta de ${displayName}`}
              className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary ring-offset-background transition-shadow hover:ring-2 hover:ring-primary/30 [&::-webkit-details-marker]:hidden"
            >
              {initials}
            </summary>
            <div className="absolute right-0 top-full z-50 mt-2 w-64 space-y-3 rounded-lg border border-border bg-card p-3 shadow-raised">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{displayName}</p>
                {session.user.email && <p className="truncate text-xs text-muted-foreground">{session.user.email}</p>}
              </div>
              <div className="border-t border-border pt-3">
                <LocaleSwitcher />
              </div>
              <div className="border-t border-border pt-3">
                <SignOutButton />
              </div>
            </div>
          </details>
        </div>
      </header>
      <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}