"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  addGroupMemberAction,
  createAreaAction,
  createGroupAction,
  deleteAreaAction,
  deleteGroupAction,
  removeGroupMemberAction,
} from "@/lib/modules/access/actions";

type AreaRow = {
  id: string;
  name: string;
  parentId: string | null;
  groupCount: number;
  childCount: number;
  templateCount: number;
};
type GroupRow = { id: string; name: string; areaId: string; areaName: string; memberIds: string[] };
type MemberRow = { userId: string; name: string | null; email: string };

function areaDepth(area: AreaRow, byId: Map<string, AreaRow>): number {
  let depth = 0;
  let cursor = area.parentId;
  while (cursor) {
    depth += 1;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return depth;
}

export function AccessAdminClient({
  areas,
  groups,
  members,
}: {
  areas: AreaRow[];
  groups: GroupRow[];
  members: MemberRow[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const areaById = new Map(areas.map((a) => [a.id, a]));
  const sortedAreas = [...areas].sort((a, b) => a.name.localeCompare(b.name));
  const memberById = new Map(members.map((m) => [m.userId, m]));

  async function run(action: () => Promise<{ ok: boolean; error?: string }>, onSuccess?: () => void) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Não foi possível concluir.");
      return;
    }
    onSuccess?.();
    router.refresh();
  }

  function onCreateArea(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "");
    const parentId = String(data.get("parentId") ?? "") || null;
    run(() => createAreaAction({ name, parentId }), () => form.reset());
  }

  function onCreateGroup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "");
    const areaId = String(data.get("areaId") ?? "");
    run(() => createGroupAction({ name, areaId }), () => form.reset());
  }

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-7 p-0">
      <div>
        <h1 className="trilheo-heading text-3xl font-bold tracking-tight">Áreas e grupos</h1>
        <p className="text-sm text-muted-foreground">
          Formulários só aparecem para membros de um grupo liberado, e só para grupos da mesma área — a menos que
          sejam marcados como Corporativo.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Áreas</h2>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {sortedAreas.length === 0 && (
            <li className="px-3 py-4 text-sm text-muted-foreground">Nenhuma área ainda.</li>
          )}
          {sortedAreas.map((area) => {
            const inUse = area.childCount + area.groupCount + area.templateCount > 0;
            return (
              <li key={area.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <span style={{ paddingLeft: `${areaDepth(area, areaById) * 16}px` }}>
                  {area.parentId ? "↳ " : ""}
                  {area.name}
                  {inUse && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {area.childCount} sub · {area.groupCount} grupo(s) · {area.templateCount} formulário(s)
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={busy || inUse}
                  title={inUse ? "Mova ou exclua subáreas, grupos e formulários antes" : undefined}
                  onClick={() => run(() => deleteAreaAction(area.id))}
                >
                  Excluir
                </Button>
              </li>
            );
          })}
        </ul>

        <form onSubmit={onCreateArea} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-2">
            <Label htmlFor="area-name">Nome da área</Label>
            <Input id="area-name" name="name" placeholder="Ex.: Filial Sul" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="area-parent">Dentro de</Label>
            <Select id="area-parent" name="parentId" defaultValue="">
              <option value="">Nenhuma (área de topo, ex.: Matriz)</option>
              {sortedAreas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={busy}>
              Criar área
            </Button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Grupos</h2>
        {groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhum grupo ainda. Crie uma área antes e depois os grupos dentro dela.
          </p>
        )}
        {groups.map((group) => {
          const available = members.filter((m) => !group.memberIds.includes(m.userId));
          return (
            <div key={group.id} className="space-y-3 rounded-md border border-border p-3">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">{group.name}</p>
                  <p className="text-xs text-muted-foreground">Área: {group.areaName}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => run(() => deleteGroupAction(group.id))}
                >
                  Excluir grupo
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                {group.memberIds.length === 0 && (
                  <span className="text-xs text-muted-foreground">Sem membros.</span>
                )}
                {group.memberIds.map((userId) => {
                  const member = memberById.get(userId);
                  return (
                    <span
                      key={userId}
                      className="inline-flex min-w-0 flex-wrap items-center gap-2 rounded-full border border-border px-3 py-1 text-xs"
                    >
                      {member?.name ?? member?.email ?? "Usuário"}
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        disabled={busy}
                        aria-label="Remover do grupo"
                        onClick={() => run(() => removeGroupMemberAction({ groupId: group.id, userId }))}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>

              {available.length > 0 && (
                <Select
                  aria-label={`Adicionar membro ao grupo ${group.name}`}
                  defaultValue=""
                  disabled={busy}
                  onChange={(e) => {
                    const userId = e.target.value;
                    if (!userId) return;
                    e.target.value = "";
                    run(() => addGroupMemberAction({ groupId: group.id, userId }));
                  }}
                >
                  <option value="">Adicionar membro…</option>
                  {available.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name ?? m.email}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          );
        })}

        <form onSubmit={onCreateGroup} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-2">
            <Label htmlFor="group-name">Nome do grupo</Label>
            <Input id="group-name" name="name" placeholder="Ex.: Inspetores" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="group-area">Área</Label>
            <Select id="group-area" name="areaId" required defaultValue="">
              <option value="" disabled>
                Escolha uma área
              </option>
              {sortedAreas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={busy || sortedAreas.length === 0}>
              Criar grupo
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
