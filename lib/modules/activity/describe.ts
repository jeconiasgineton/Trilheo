import type { ActivityAction, ActivityEntityType, ActivityPayload } from "./constants";

const OUTCOME_TEXT: Record<string, string> = {
  ATINGIDO: "atingido",
  PARCIAL: "parcial",
  NAO_ATINGIDO: "não atingido",
};

export type ActivityRow = {
  entityType: string;
  action: string;
  actorName: string | null;
  /** Nulo para envio público ou ação sem usuário. */
  actorId: string | null;
  payload: ActivityPayload | null;
};

/** Nome do ator para exibição: nome, depois e-mail; sem ator, "Envio público" ou "Sistema". */
export function actorDisplayName(row: Pick<ActivityRow, "actorName" | "actorId" | "payload" | "action" | "entityType">): string {
  if (row.actorName) return row.actorName;
  if (row.actorId) return "Usuário removido";
  if (row.entityType === "IDEA" && row.action === "CREATED" && row.payload?.public === true) {
    return "Envio público";
  }
  return "Sistema";
}

/** Frase em português para a linha do tempo. Ex.: "Ana aprovou como admin e gerou o projeto". */
export function describeActivity(row: ActivityRow): string {
  const actor = actorDisplayName(row);
  const p = row.payload ?? {};
  const entity = row.entityType as ActivityEntityType;
  const action = row.action as ActivityAction;

  if (entity === "IDEA") {
    switch (action) {
      case "CREATED":
        return `${actor} criou a ideia`;
      case "UPDATED":
        return `${actor} editou a ideia`;
      case "STAGE_CHANGED": {
        const to = String(p.to ?? "");
        if (p.stageType === "APPROVED") return `${actor} aprovou a ideia (${to})`;
        if (p.stageType === "REJECTED") return `${actor} reprovou a ideia (${to})`;
        return `${actor} moveu a ideia de ${String(p.from ?? "?")} para ${to}`;
      }
      default:
        return `${actor} registrou uma ação na ideia`;
    }
  }

  switch (action) {
    case "CREATED":
      return `${actor} criou o business case`;
    case "UPDATED":
      return `${actor} editou o business case`;
    case "SUBMITTED":
      return `${actor} enviou o business case para aprovação`;
    case "APPROVED_GESTOR":
      return `${actor} aprovou como gestor`;
    case "APPROVED_ADMIN":
      return `${actor} aprovou como admin e gerou o projeto`;
    case "REJECTED":
      return `${actor} reprovou o business case`;
    case "BENEFIT_RECORDED":
      return `${actor} registrou o benefício de ${formatPeriod(String(p.period ?? ""))}`;
    case "COPILOT_QUERY":
      return `${actor} consultou o Copilot sobre este business case`;
    case "PROJECT_CLOSED":
      return `${actor} encerrou o projeto com resultado ${OUTCOME_TEXT[String(p.outcome ?? "")] ?? "não informado"}`;
    default:
      return `${actor} registrou uma ação no business case`;
  }
}

/** "2026-03" -> "03/2026". Entradas inválidas voltam como vieram. */
export function formatPeriod(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  return match ? `${match[2]}/${match[1]}` : period;
}
