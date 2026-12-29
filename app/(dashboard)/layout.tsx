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
import { db } from "@/lib/db";
import { emailConfirmationRequired } from "@/lib/modules/auth/verification";
import { getNavTree } from "@/lib/modules/workspace/nav";
import { listMyOrganizations } from "@/lib/modules/organization/service";
import { OrgSwitcher } from "./org-switcher";
import { SignOutButton } from "./sign-out-button";
import { NavRail, type RailItem, type RailMoreItem } from "./nav-rail";
import { NavTree } from "./nav-tree";

/**
 * `middleware.ts` já bloqueia requisições sem sessão para tudo fora
 * de /login, /signup e /api/auth, mas repetimos a checagem aqui
 * (defesa em profundidade, mesmo padrão usado nas server actions).
 *
 * Layout: trilho de ícones à esquerda, árvore workspace → espaço → workflow
 * ao lado (desktop) e barra superior com busca e conta. No celular, o
 * trilho vira barra inferior e a árvore some (o Workspace ainda lista tudo).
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

  // Confirmação de e-mail: enquanto não confirmada (com serviço de e-mail ativo), só a tela de confirmação.
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { emailVerifiedAt: true } });
  if (me && emailConfirmationRequired(me)) {
    redirect("/verificar-email");
  }
  const role = session.user.role;
  const t = getTranslator(getLocale());
  const displayName = session.user.name ?? session.user.email ?? "";
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?";
  const [unreadCount, tree, myOrgs] = await Promise.all([
    countUnreadNotifications(session.user.organizationId, session.user.id),
    getNavTree(session.user.organizationId, { userId: session.user.id, role }),
    listMyOrganizations(session.user.id),
  ]);

  const items: RailItem[] = [
    { href: `/${orgSlug}`, label: "Início", icon: "home", exact: true },
    { href: `/${orgSlug}/workspace`, label: t("nav.workspace"), icon: "workspace" },
    { href: `/${orgSlug}/innovation`, label: t("nav.innovation"), icon: "innovation" },
    { href: `/${orgSlug}/forms`, label: t("nav.forms"), icon: "forms" },
    { href: `/${orgSlug}/knowledge`, label: "Conhecimento", icon: "knowledge" },
    { href: `/${orgSlug}/avisos`, label: "Avisos", icon: "bell", badge: unreadCount },
  ];

  const moreItems: RailMoreItem[] = [
    { href: `/${orgSlug}/settings/members`, label: t("nav.members") },
    { href: `/${orgSlug}/settings/organizacoes`, label: "Organizações" },
    ...(can(role, "group:manage") ? [{ href: `/${orgSlug}/settings/access`, label: "Áreas e grupos" }] : []),
    ...(can(role, "apikey:manage") ? [{ href: `/${orgSlug}/settings/integracoes`, label: "Integrações" }] : []),
    ...(can(role, "billing:manage") ? [{ href: `/${orgSlug}/settings/billing`, label: "Billing" }] : []),
  ];

  return (
    <div className="min-h-screen bg-background">
      <NavRail items={items} moreItems={moreItems} />
      <NavTree orgSlug={orgSlug} workspaces={tree} />

      <div className="min-w-0 pb-20 lg:pb-0 lg:pl-[336px]">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur lg:px-8">
          <Link href={`/${orgSlug}`} className="shrink-0 text-base font-bold tracking-tight text-foreground lg:hidden">
            Trilheo
          </Link>
          <form action={`/${orgSlug}/busca`} method="GET" role="search" className="ml-auto flex min-w-0 flex-1 justify-end lg:flex-none">
            <label htmlFor="busca-header" className="sr-only">
              Buscar no Trilheo
            </label>
            <input
              id="busca-header"
              name="q"
              type="search"
              placeholder="Buscar"
              maxLength={100}
              className="w-full max-w-xs rounded-lg border border-input bg-card px-3 py-1.5 text-sm shadow-sm lg:w-72"
            />
          </form>
          <details className="group relative shrink-0">
            <summary
              aria-label={`Conta de ${displayName}`}
              className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary transition-shadow hover:ring-2 hover:ring-primary/30 [&::-webkit-details-marker]:hidden"
            >
              {initials}
            </summary>
            <div className="absolute right-0 top-full z-50 mt-2 w-64 space-y-3 rounded-xl border border-border bg-card p-3 shadow-raised">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{displayName}</p>
                {session.user.email && <p className="truncate text-xs text-muted-foreground">{session.user.email}</p>}
              </div>
              {myOrgs.length > 1 && (
                <div className="border-t border-border pt-3">
                  <OrgSwitcher orgs={myOrgs} activeId={session.user.organizationId} />
                </div>
              )}
              <div className="border-t border-border pt-3">
                <LocaleSwitcher />
              </div>
              <div className="border-t border-border pt-3">
                <SignOutButton />
              </div>
            </div>
          </details>
        </header>
        <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
