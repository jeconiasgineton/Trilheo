"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createOrganizationAction, leaveOrganizationAction, renameOrganizationAction } from "@/lib/modules/organization/actions";

type Org = { id: string; name: string; slug: string; role: string };

const ROLE_LABEL: Record<string, string> = {
  OWNER: "Proprietário",
  ADMIN: "Administrador",
  GESTOR: "Gestor",
  LIDER: "Líder",
  MEMBRO: "Membro",
  CONVIDADO: "Convidado",
};

/** Organizações da pessoa: trocar, criar, renomear a ativa (ADMIN/OWNER) e sair. */
export function OrganizationsClient({
  activeId,
  organizations,
  canRename,
}: {
  activeId: string;
  organizations: Org[];
  canRename: boolean;
}) {
  const router = useRouter();
  const { update } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [busy, setBusy] = useState(false);
  const active = organizations.find((o) => o.id === activeId);

  async function switchTo(org: Org) {
    setBusy(true);
    await update({ organizationId: org.id });
    router.push(`/${org.slug}`);
    router.refresh();
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await createOrganizationAction(newName);
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    await update({ organizationId: result.data.id });
    router.push(`/${result.data.slug}`);
    router.refresh();
  }

  async function rename(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await renameOrganizationAction(renameTo);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setNotice("Nome da organização atualizado.");
    setRenameTo("");
    router.refresh();
  }

  async function leave(org: Org) {
    if (!window.confirm(`Sair de ${org.name}? Você perde o acesso aos workspaces dela.`)) return;
    setBusy(true);
    setError(null);
    const result = await leaveOrganizationAction(org.id);
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    const next = organizations.find((o) => o.id !== org.id);
    if (next && org.id === activeId) await update({ organizationId: next.id });
    router.push(next ? `/${next.slug}` : "/");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Organizações</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Você pode fazer parte de mais de uma organização. A ativa é a que aparece no painel.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      <section className="rounded-xl border border-border bg-card shadow-sm">
        <ul className="divide-y divide-border">
          {organizations.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {o.name}
                  {o.id === activeId && (
                    <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      ativa
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">{ROLE_LABEL[o.role] ?? o.role}</p>
              </div>
              {o.id !== activeId && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => switchTo(o)}>
                  Usar esta
                </Button>
              )}
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => leave(o)}>
                Sair
              </Button>
            </li>
          ))}
        </ul>
      </section>

      {canRename && active && (
        <form onSubmit={rename} className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <h2 className="text-base font-semibold tracking-tight">Renomear “{active.name}”</h2>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 space-y-2">
              <Label htmlFor="org-rename">Novo nome</Label>
              <Input id="org-rename" value={renameTo} onChange={(e) => setRenameTo(e.target.value)} required minLength={2} />
            </div>
            <Button type="submit" disabled={busy}>
              Salvar
            </Button>
          </div>
        </form>
      )}

      <form onSubmit={create} className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="text-base font-semibold tracking-tight">Criar nova organização</h2>
        <p className="mt-1 text-xs text-muted-foreground">Quem cria uma organização entra como proprietário.</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor="org-new">Nome</Label>
            <Input id="org-new" value={newName} onChange={(e) => setNewName(e.target.value)} required minLength={2} />
          </div>
          <Button type="submit" disabled={busy}>
            Criar
          </Button>
        </div>
      </form>
    </div>
  );
}
