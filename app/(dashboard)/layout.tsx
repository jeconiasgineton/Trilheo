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
  const unreadCount = await countUnreadNotifications(session.user.organizationId, session.user.id);

  return (
    <div className="min-h-screen bg-background">
      <header className="flex flex-col gap-3 border-b border-border bg-card px-4 py-3 shadow-sm lg:flex-row lg:items-center lg:justify-between lg:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
          <span className="shrink-0 text-xl font-semibold text-foreground">Trilheo</span>
          <nav className="trilheo-nav flex w-full min-w-0 items-center gap-4 overflow-x-auto whitespace-nowrap pb-1 text-sm text-muted-foreground lg:w-auto">
            <Link href={`/${orgSlug}/workspace`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              {t("nav.workspace")}
            </Link>
            <Link href={`/${orgSlug}/innovation`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              {t("nav.innovation")}
            </Link>
            <Link href={`/${orgSlug}/forms`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              {t("nav.forms")}
            </Link>
            <Link href={`/${orgSlug}/workflows`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              Workflows
            </Link>
            <Link href={`/${orgSlug}/knowledge`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              Conhecimento
            </Link>
            <Link href={`/${orgSlug}/avisos`} className="flex shrink-0 items-center gap-1 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              Avisos
              {unreadCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </Link>
            <Link href={`/${orgSlug}/settings/members`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
              {t("nav.members")}
            </Link>
            {can(session.user.role, "group:manage") && (
              <Link href={`/${orgSlug}/settings/access`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
                Áreas e grupos
              </Link>
            )}
            {can(session.user.role, "apikey:manage") && (
              <Link href={`/${orgSlug}/settings/integracoes`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
                Integrações
              </Link>
            )}
            {can(session.user.role, "billing:manage") && (
              <Link href={`/${orgSlug}/settings/billing`} className="shrink-0 rounded-sm py-1.5 transition-colors duration-fast hover:text-primary focus-visible:text-primary">
                Billing
              </Link>
            )}
          </nav>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3 text-sm text-muted-foreground">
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
              className="w-28 rounded-md border border-input bg-background px-2 py-1 text-sm sm:w-40 lg:w-56"
            />
          </form>
          <LocaleSwitcher />
          <span className="min-w-0 break-all">{session.user.name ?? session.user.email}</span>
          <SignOutButton />
        </div>
      </header>
      <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}