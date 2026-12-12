"use client";

import { signOut } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n/client";

async function clearOfflineCaches() {
  if (!("caches" in window)) return;
  for (const key of await caches.keys()) {
    if (key.startsWith("trilheo-")) await caches.delete(key);
  }
}

export function SignOutButton() {
  const t = useTranslations();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await clearOfflineCaches();
        await signOut({ callbackUrl: "/login" });
      }}
    >
      {t("nav.signOut")}
    </Button>
  );
}
