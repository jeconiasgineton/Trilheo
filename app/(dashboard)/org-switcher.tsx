"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useState } from "react";

/** Troca a organização ativa pelo menu da conta. Só lista organizações em que a pessoa tem vínculo. */
export function OrgSwitcher({
  orgs,
  activeId,
}: {
  orgs: Array<{ id: string; name: string; slug: string }>;
  activeId: string;
}) {
  const router = useRouter();
  const { update } = useSession();
  const [busy, setBusy] = useState(false);

  async function choose(id: string) {
    const target = orgs.find((o) => o.id === id);
    if (!target || id === activeId) return;
    setBusy(true);
    await update({ organizationId: id });
    router.push(`/${target.slug}`);
    router.refresh();
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Organização</p>
      <select
        aria-label="Trocar de organização"
        value={activeId}
        disabled={busy}
        onChange={(e) => choose(e.target.value)}
        className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
      >
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}
