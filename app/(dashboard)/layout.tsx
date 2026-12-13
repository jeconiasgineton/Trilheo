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
    <div className="min-h-screen bg-muted">
      <header className="flex items-center justify-between border-b border-border bg-background px-6 py-3">
        <div className="flex items-center gap-6">
          <span className="text-sm font-semibold">Trilheo</span>
          <nav className="flex items-center gap-4 text-sm text-muted-foreground">
            <Link href={`/${orgSlug}/workspace`} className="hover:text-foreground">
              {t("nav.workspace")}
            </Link>
            <Link href={`/${orgSlug}/innovation`} className="hover:text-foreground">
              {t("nav.innovation")}
            </Link>
            <Link href={`/${orgSlug}/forms`} className="hover:text-foreground">
              {t("nav.forms")}
            </Link>
            <Link href={`/${orgSlug}/workflows`} className="hover:text-foreground">
              Workflows
            </Link>
            <Link href={`/${orgSlug}/knowledge`} className="hover:text-foreground">
              Conhecimento
            </Link>
            <Link href={`/${orgSlug}/avisos`} className="flex items-center gap-1 hover:text-foreground">
              Avisos
              {unreadCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </Link>
            <Link href={`/${orgSlug}/settings/members`} className="hover:text-foreground">
              {t("nav.members")}
            </Link>
            {can(session.user.role, "group:manage") && (
              <Link href={`/${orgSlug}/settings/access`} className="hover:text-foreground">
                Áreas e grupos
              </Link>
            )}
            {can(session.user.role, "apikey:manage") && (
              <Link href={`/${orgSlug}/settings/integracoes`} className="hover:text-foreground">
                Integrações
              </Link>
            )}
            {can(session.user.role, "billing:manage") && (
              <Link href={`/${orgSlug}/settings/billing`} className="hover:text-foreground">
                Billing
              </Link>
            )}
          </nav>
        </div>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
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
          <span>{session.user.name ?? session.user.email}</span>
          <SignOutButton />
        </div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}