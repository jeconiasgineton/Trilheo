"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/lib/modules/notification/actions";

type Item = {
  id: string;
  kind: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

const KIND_LABEL: Record<string, string> = {
  MENTION: "Menção",
  ASSIGNED: "Atribuição",
  TASK_COMMENT: "Comentário",
};

const DATE = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function AvisosClient({ items }: { items: Item[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unread = items.filter((i) => !i.readAt).length;

  async function markOne(id: string) {
    const result = await markNotificationReadAction(id);
    if (!result.ok) setError(result.error);
    router.refresh();
  }

  async function markAll() {
    setBusy(true);
    const result = await markAllNotificationsReadAction();
    setBusy(false);
    if (!result.ok) setError(result.error);
    router.refresh();
  }

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="trilheo-heading text-xl font-semibold sm:text-2xl">Avisos</h1>
          <p className="text-sm text-muted-foreground">
            {unread > 0 ? `${unread} não lido(s)` : "Tudo em dia"}
          </p>
        </div>
        {unread > 0 && (
          <Button variant="outline" onClick={markAll} disabled={busy}>
            Marcar todos como lidos
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Nenhum aviso ainda. Você verá aqui menções, atribuições e comentários nas suas tarefas.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card shadow-sm">
          {items.map((item) => (
            <li
              key={item.id}
              className={`flex flex-wrap items-start justify-between gap-3 p-4 ${item.readAt ? "" : "bg-primary/5"}`}
            >
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">
                  {KIND_LABEL[item.kind] ?? item.kind} · {DATE.format(new Date(item.createdAt))}
                </p>
                <p className={`text-sm ${item.readAt ? "text-muted-foreground" : "font-medium"}`}>
                  {item.message}
                </p>
              </div>
              {!item.readAt && (
                <Button variant="ghost" size="sm" onClick={() => markOne(item.id)}>
                  Marcar como lido
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
