"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { resendVerificationAction } from "@/lib/modules/invitation/actions";

export function ResendVerification() {
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function resend() {
    setSaving(true);
    setMessage(null);
    const result = await resendVerificationAction();
    setSaving(false);
    if (!result.ok) setMessage(result.error);
    else if (result.data.sent) setMessage("Enviamos um novo link para o seu e-mail.");
    else setMessage("Não foi possível enviar o e-mail agora. Tente de novo mais tarde.");
  }

  return (
    <div className="space-y-3">
      {message && <p className="text-sm text-muted-foreground" role="status">{message}</p>}
      <Button variant="outline" onClick={resend} disabled={saving}>
        {saving ? "Enviando…" : "Reenviar e-mail de confirmação"}
      </Button>
    </div>
  );
}
