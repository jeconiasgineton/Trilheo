"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { canChangeRole, type Role } from "@/lib/modules/permissions";
import {
  changeRoleAction,
  inviteMemberAction,
  removeMemberAction,
} from "@/lib/modules/auth/actions";
import {
  addGroupMemberAction,
  removeGroupMemberAction,
} from "@/lib/modules/access/actions";

const INVITE_ROLES: Role[] = ["ADMIN", "GESTOR", "LIDER", "MEMBRO", "CONVIDADO"];
const ALL_ROLES: Role[] = ["OWNER", "ADMIN", "GESTOR", "LIDER", "MEMBRO", "CONVIDADO"];

type MemberRow = {
  id: string;
  role: Role;
  user: { id: string; name: string | null; email: string };
};
type GroupOption = { id: string; name: string; areaName: string; memberIds: string[] };

export function MembersClient({
  members,
  currentUserRole,
  currentMemberId,
  canInvite,
  canChangeRole: canChangeRoleAtAll,
  canRemove,
  groups,
  canManageGroups,
}: {
  members: MemberRow[];
  currentUserRole: Role;
  currentMemberId: string | null;
  canInvite: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
  groups: GroupOption[];
  canManageGroups: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function report(result: { ok: true; data: unknown } | { ok: false; error: string }) {
    if (!result.ok) {
      setError(result.error);
      setNotice(null);
    } else {
      setError(null);
      router.refresh();
    }
  }

  async function handleInvite(email: string, name: string, role: Role) {
    const result = await inviteMemberAction({ email, name: name || undefined, role });
    if (result.ok) {
      setError(null);
      if (result.data.temporaryPassword) {
        setNotice(
          result.data.emailSent
            ? `Membro criado. Um e-mail com a senha temporária foi enviado para ${result.data.user.email}.`
            : `Membro criado. Senha temporária (repasse manualmente): ${result.data.temporaryPassword}`,
        );
      } else {
        setNotice("Usuário já existente adicionado à organização.");
      }
      router.refresh();
    } else {
      report(result);
    }
  }

  async function handleChangeRole(memberId: string, role: Role) {
    report(await changeRoleAction({ memberId, role }));
  }

  async function handleRemove(memberId: string) {
    report(await removeMemberAction(memberId));
  }

  async function handleAddGroup(groupId: string, userId: string) {
    report(await addGroupMemberAction({ groupId, userId }));
  }

  async function handleRemoveGroup(groupId: string, userId: string) {
    report(await removeGroupMemberAction({ groupId, userId }));
  }

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-7">
      <h1 className="trilheo-heading text-2xl font-semibold">Membros da organização</h1>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{notice}</p>
      )}

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="trilheo-table w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Membro</th>
              <th className="px-3 py-2">Papel</th>
              <th className="px-3 py-2">Áreas e grupos</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const isSelf = m.id === currentMemberId;
              const allowedTargetRoles = ALL_ROLES.filter((r) =>
                canChangeRole(currentUserRole, m.role, r),
              );
              const memberGroups = groups.filter((g) => g.memberIds.includes(m.user.id));
              const availableGroups = groups.filter((g) => !g.memberIds.includes(m.user.id));
              return (
                <tr key={m.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">
                    {m.user.name ?? m.user.email}
                    {isSelf && <span className="ml-1 text-xs text-muted-foreground">(você)</span>}
                  </td>
                  <td className="px-3 py-2">
                    {canChangeRoleAtAll && allowedTargetRoles.length > 0 ? (
                      <Select
                        value={m.role}
                        onChange={(e) => handleChangeRole(m.id, e.target.value as Role)}
                        className="w-auto"
                      >
                        {!allowedTargetRoles.includes(m.role) && (
                          <option value={m.role}>{m.role}</option>
                        )}
                        {allowedTargetRoles.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      m.role
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {memberGroups.length === 0 && (
                        <span className="text-xs text-muted-foreground">Sem grupo</span>
                      )}
                      {memberGroups.map((g) => (
                        <span
                          key={g.id}
                          className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"
                        >
                          {g.name}
                          <span className="text-muted-foreground">· {g.areaName}</span>
                          {canManageGroups && (
                            <button
                              type="button"
                              aria-label={`Remover de ${g.name}`}
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => handleRemoveGroup(g.id, m.user.id)}
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                      {canManageGroups && availableGroups.length > 0 && (
                        <Select
                          aria-label={`Adicionar ${m.user.name ?? m.user.email} a um grupo`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) handleAddGroup(e.target.value, m.user.id);
                          }}
                          className="h-7 w-auto text-xs"
                        >
                          <option value="">+ grupo</option>
                          {availableGroups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({g.areaName})
                            </option>
                          ))}
                        </Select>
                      )}
                      {canManageGroups && groups.length === 0 && (
                        <span className="text-xs text-muted-foreground">
                          Crie grupos em Áreas e grupos
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canRemove && !isSelf && (
                      <button
                        type="button"
                        className="text-xs text-destructive hover:underline"
                        onClick={() => handleRemove(m.id)}
                      >
                        Remover
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canInvite && <InviteForm onInvite={handleInvite} />}
    </div>
  );
}

function InviteForm({
  onInvite,
}: {
  onInvite: (email: string, name: string, role: Role) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("MEMBRO");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setSaving(true);
    await onInvite(email.trim(), name.trim(), role);
    setSaving(false);
    setEmail("");
    setName("");
  }

  return (
    <section className="rounded-md border border-border bg-card p-4 shadow-sm">
      <h2 className="font-semibold">Convidar membro</h2>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-2">
        <div className="space-y-2">
          <Label htmlFor="invite-email">Email</Label>
          <Input
            id="invite-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="invite-name">Nome (opcional)</Label>
          <Input id="invite-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="invite-role">Papel</Label>
          <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {INVITE_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" disabled={saving}>
          {saving ? "..." : "Convidar"}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">
        Se o email não tiver conta, uma senha temporária é gerada e enviada por e-mail
        automaticamente; se o envio não estiver configurado ou falhar, ela aparece aqui uma
        única vez para repassar manualmente.
      </p>
    </section>
  );
}
