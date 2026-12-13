/** Eventos que o webhook pode assinar (fase 11). */
export const WEBHOOK_EVENTS = [
  "task.created",
  "task.completed",
  "idea.stage_changed",
  "business_case.approved",
  "benefit.recorded",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  "task.created": "Tarefa criada",
  "task.completed": "Tarefa concluída",
  "idea.stage_changed": "Ideia mudou de etapa",
  "business_case.approved": "Business case aprovado",
  "benefit.recorded": "Benefício registrado",
};

export function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value);
}

/** Limite de requisições por chave de API: janela fixa de 1 minuto. */
export const API_RATE_LIMIT_PER_MINUTE = 60;
export const API_RATE_WINDOW_MS = 60_000;

/** Início da janela fixa que contém `now`. */
export function rateWindowStart(now: Date, windowMs = API_RATE_WINDOW_MS): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}
