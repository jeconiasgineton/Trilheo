"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavIcon, type NavIconName } from "./nav-icons";
import { cn } from "@/lib/utils";

export type RailItem = { href: string; label: string; icon: NavIconName; exact?: boolean; badge?: number };
export type RailMoreItem = { href: string; label: string };

/**
 * Trilho de ícones à esquerda (desktop) e barra inferior (celular).
 * "Mais" concentra administração; a conta fica na barra superior.
 */
export function NavRail({
  items,
  moreItems,
}: {
  items: RailItem[];
  moreItems: RailMoreItem[];
}) {
  const pathname = usePathname();

  function isActive(item: RailItem) {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  return (
    <nav
      aria-label="Principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card lg:inset-y-0 lg:right-auto lg:w-[88px] lg:border-r lg:border-t-0"
    >
      <div className="flex h-full overflow-x-auto lg:flex-col lg:overflow-visible">
        <Link
          href={items[0]?.href ?? "/"}
          aria-label="Trilheo"
          className="hidden shrink-0 items-center justify-center py-3 lg:flex"
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M5 19c4 0 3-7 7-7s3-7 7-7" />
            </svg>
          </span>
        </Link>

        <ul className="flex flex-none items-stretch gap-0.5 px-1 py-1 lg:min-w-0 lg:flex-1 lg:flex-col lg:justify-start lg:gap-1 lg:px-2 lg:py-2">
          {items.map((item) => {
            const active = isActive(item);
            return (
              <li key={item.href} className="flex w-[84px] shrink-0 lg:w-auto lg:flex-none">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex w-full flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-[10px] font-medium leading-tight transition-colors duration-fast hover:bg-muted hover:text-foreground lg:text-[11px]",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <span className={cn("relative flex h-8 w-10 items-center justify-center rounded-xl", active && "bg-primary/10")}>
                    <NavIcon name={item.icon} />
                    {item.badge && item.badge > 0 ? (
                      <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full whitespace-nowrap text-center leading-tight lg:whitespace-normal">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>

        {moreItems.length > 0 && (
          <details className="group relative flex w-[84px] shrink-0 items-stretch px-1 py-1 lg:mt-auto lg:w-auto lg:px-2 lg:py-2">
            <summary className="flex w-full cursor-pointer list-none flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 whitespace-nowrap text-[10px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground lg:text-[11px] [&::-webkit-details-marker]:hidden">
              <span className="flex h-8 w-10 items-center justify-center rounded-xl">
                <NavIcon name="more" />
              </span>
              Mais
            </summary>
            <div className="absolute bottom-full right-0 z-50 mb-2 w-52 rounded-xl border border-border bg-card p-1.5 shadow-raised lg:bottom-0 lg:left-full lg:right-auto lg:mb-0 lg:ml-2">
              {moreItems.map((m) => (
                <Link
                  key={m.href}
                  href={m.href}
                  className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-muted"
                >
                  {m.label}
                </Link>
              ))}
            </div>
          </details>
        )}
      </div>
    </nav>
  );
}
