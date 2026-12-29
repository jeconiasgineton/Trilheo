"use client";

import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signupInvitationAction } from "@/lib/modules/invitation/actions";

/** Cadastro por convite: a pessoa escolhe nome e senha, e entra direto no painel. */
export function InviteSignupForm({ token, email, organizationName }: { token: string; email: string; organizationName: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const result = await signupInvitationAction({ token, name, password });
    if (!result.ok) {
      setError(result.error);
      setSaving(false);
      return;
    }
    const login = await signIn("credentials", { email, password, redirect: false });
    if (login?.error) {
      setError("Conta criada, mas não foi possível entrar. Use a tela de login.");
      setSaving(false);
      return;
    }
    router.push(`/${result.data.organizationSlug}`);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Você foi convidado para <strong className="text-foreground">{organizationName}</strong>. Crie sua conta com este e-mail:
      </p>
      <div className="space-y-1">
        <Label>E-mail</Label>
        <Input value={email} readOnly disabled />
      </div>
      <div className="space-y-1">
        <Label htmlFor="invite-name">Nome</Label>
        <Input id="invite-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="invite-password">Senha</Label>
        <Input
          id="invite-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          autoComplete="new-password"
        />
        <p className="text-xs text-muted-foreground">Mínimo de 8 caracteres.</p>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={saving}>
        {saving ? "Criando conta…" : "Criar conta e entrar"}
      </Button>
    </form>
  );
}
