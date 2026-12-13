"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createApiKeyAction,
  createWebhookEndpointAction,
  deleteWebhookEndpointAction,
  redeliverWebhookDeliveryAction,
  revokeApiKeyAction,
  setWebhookEndpointActiveAction,
} from "@/lib/modules/integrations/actions";

const WEBHOOK_EVENT_OPTIONS = [
  { value: "task.created", label: "Tarefa criada" },
  { value: "task.completed", label: "Tarefa concluída" },
  { value: "idea.stage_changed", label: "Ideia mudou de etapa" },
  { value: "business_case.approved", label: "Business case aprovado" },
  { value: "benefit.recorded", label: "Benefício registrado" },
];

const SELECT_CLASS =
  "h-10 rounded-md border border-input bg-card px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type KeyRow = {
  id: string;
  name: string;
  prefix: string;
  scope: "READ" | "WRITE";
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
};
type EndpointRow = { id: string; url: string; events: string[]; active: boolean };
type DeliveryRow = {
  id: string;
  event: string;
  status: string;
  attempts: number;
  responseCode: number | null;
  error: string | null;
  createdAt: string;
  url: string;
};

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

function fmt(iso: string | null): string {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function IntegrationsClient({
  keys,
  endpoints,
  deliveries,
}: {
  keys: KeyRow[];
  endpoints: EndpointRow[];
  deliveries: DeliveryRow[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<{ url: string; secret: string } | null>(null);

  async function run<T>(action: () => Promise<Result<T>>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      router.refresh();
      return result.data;
    } finally {
      setBusy(false);
    }
  }

  async function onCreateKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = await run(() =>
      createApiKeyAction({ name: form.get("name"), scope: form.get("scope") }),
    );
    if (data) {
      setNewKey(data.key);
      event.currentTarget.reset();
    }
  }

  async function onCreateEndpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const events = form.getAll("events").map(String);
    const data = await run(() =>
      createWebhookEndpointAction({ url: form.get("url"), events }),
    );
    if (data) {
      setNewSecret({ url: data.url, secret: data.secret });
      event.currentTarget.reset();
    }
  }

  return (
    <div className="trilheo-page space-y-10">
      <header>
        <h1 className="trilheo-heading text-2xl font-semibold">Integrações</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Chaves de API para ler e criar dados, e webhooks para receber eventos do Trilheo.
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-4">
        <h2 className="trilheo-heading text-lg font-semibold">Chaves de API</h2>
        <p className="text-sm text-muted-foreground">
          Envie a chave no cabeçalho <code>Authorization: Bearer &lt;chave&gt;</code>. Endpoints: <code>GET /api/v1/tasks?listId=…</code>, <code>POST /api/v1/tasks</code> e <code>GET /api/v1/business-cases</code>. Limite de 60 requisições por minuto por chave.
        </p>

        {newKey && (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-4 space-y-2">
            <p className="text-sm font-medium">Copie a chave agora. Ela não será mostrada de novo.</p>
            <code className="block break-all rounded bg-muted px-3 py-2 text-sm">{newKey}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => setNewKey(null)}>
              Já copiei
            </Button>
          </div>
        )}

        <form onSubmit={onCreateKey} className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <Label htmlFor="key-name">Nome</Label>
            <Input id="key-name" name="name" required maxLength={80} placeholder="Ex.: Planilha de acompanhamento" className="w-64" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="key-scope">Permissão</Label>
            <select id="key-scope" name="scope" defaultValue="READ" className={SELECT_CLASS}>
              <option value="READ">Somente leitura</option>
              <option value="WRITE">Leitura e escrita</option>
            </select>
          </div>
          <Button type="submit" disabled={busy}>Criar chave</Button>
        </form>

        {keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma chave criada.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-sm">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">
                    {k.name} <span className="text-muted-foreground">({k.scope === "WRITE" ? "leitura e escrita" : "somente leitura"})</span>
                  </p>
                  <p className="text-muted-foreground">
                    <code>{k.prefix}…</code> · criada em {fmt(k.createdAt)} · último uso: {fmt(k.lastUsedAt)}
                  </p>
                </div>
                {k.revoked ? (
                  <span className="text-muted-foreground">Revogada</span>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Revogar a chave "${k.name}"? Quem a usa perde o acesso.`)) {
                        void run(() => revokeApiKeyAction(k.id));
                      }
                    }}
                  >
                    Revogar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="trilheo-heading text-lg font-semibold">Webhooks</h2>
        <p className="text-sm text-muted-foreground">
          Cada entrega é um POST em JSON, assinado com o cabeçalho <code>Trilheo-Signature</code> (<code>t=…,v1=…</code>, HMAC-SHA256 com o segredo do endpoint sobre <code>t.corpo</code>). Só HTTPS, e redirecionamentos não são seguidos.
        </p>

        {newSecret && (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-4 space-y-2">
            <p className="text-sm font-medium">Segredo de {newSecret.url}. Copie agora; ele não será mostrado de novo.</p>
            <code className="block break-all rounded bg-muted px-3 py-2 text-sm">{newSecret.secret}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => setNewSecret(null)}>
              Já copiei
            </Button>
          </div>
        )}

        <form onSubmit={onCreateEndpoint} className="space-y-3">
          <div className="grid gap-1">
            <Label htmlFor="endpoint-url">Endereço (HTTPS)</Label>
            <Input id="endpoint-url" name="url" type="url" required maxLength={2048} placeholder="https://exemplo.com/trilheo" className="max-w-xl" />
          </div>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Eventos</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {WEBHOOK_EVENT_OPTIONS.map((opt) => (
                <label key={opt.value} className="flex items-center gap-2">
                  <input type="checkbox" name="events" value={opt.value} defaultChecked={opt.value === "task.completed"} />
                  {opt.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" disabled={busy}>Criar webhook</Button>
        </form>

        {endpoints.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum webhook cadastrado.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-sm">
            {endpoints.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="break-all font-medium">{e.url}</p>
                  <p className="text-muted-foreground">
                    {e.events.map((ev) => WEBHOOK_EVENT_OPTIONS.find((o) => o.value === ev)?.label ?? ev).join(", ")}
                    {!e.active && " · pausado"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(() => setWebhookEndpointActiveAction(e.id, !e.active))}>
                    {e.active ? "Pausar" : "Ativar"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Excluir este webhook e o histórico de entregas?")) {
                        void run(() => deleteWebhookEndpointAction(e.id));
                      }
                    }}
                  >
                    Excluir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Últimas entregas</h2>
        {deliveries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma entrega ainda.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Quando</th>
                  <th className="px-3 py-2 font-medium">Evento</th>
                  <th className="px-3 py-2 font-medium">Destino</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3 py-2 whitespace-nowrap">{fmt(d.createdAt)}</td>
                    <td className="px-3 py-2"><code>{d.event}</code></td>
                    <td className="px-3 py-2 max-w-xs truncate">{d.url}</td>
                    <td className="px-3 py-2">
                      {d.status === "SUCCESS" && "Enviado"}
                      {d.status === "PENDING" && "Pendente"}
                      {d.status === "FAILED" && (
                        <span className="text-destructive">Falhou{d.error ? `: ${d.error}` : ""}</span>
                      )}
                      <span className="ml-1 text-muted-foreground">({d.attempts} tentativa(s))</span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {d.status === "FAILED" && (
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(() => redeliverWebhookDeliveryAction(d.id))}>
                          Reenviar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
