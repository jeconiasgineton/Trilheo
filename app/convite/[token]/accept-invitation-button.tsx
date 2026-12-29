"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { acceptInvitationAction } from "@/lib/modules/invitation/actions";

/** Aceite por quem já está logado com o e-mail convidado. */
export function AcceptInvitationButton({ token, organizationSlug }: { token: string; organizationSlug: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function accept() {
    setSaving(true);
    setError(null);
    const result = await acceptInvitationAction(token);
    if (!result.ok) {
      setError(result.error);
      setSaving(false);
      return;
    }
    router.push(`/${organizationSlug}`);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button className="w-full" onClick={accept} disabled={saving}>
        {saving ? "Aceitando…" : "Aceitar convite"}
      </Button>
    </div>
  );
}
