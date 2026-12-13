/**
 * Log de atividade dos objetos de inovação (fase 4 do plano de melhorias).
 *
 * `entityType` e `action` são String no banco, validados aqui. Assim um novo
 * tipo de evento não exige migração.
 */

export const ACTIVITY_ENTITY_TYPES = ["IDEA", "BUSINESS_CASE"] as const;
export type ActivityEntityType = (typeof ACTIVITY_ENTITY_TYPES)[number];

export const ACTIVITY_ACTIONS = [
  "CREATED",
  "UPDATED",
  "STAGE_CHANGED",
  "SUBMITTED",
  "APPROVED_GESTOR",
  "APPROVED_ADMIN",
  "REJECTED",
  "BENEFIT_RECORDED",
  "PROJECT_CLOSED",
  "COPILOT_QUERY",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** Valores de payload aceitos. Mantido simples (texto, número, booleano ou nulo) para caber em JSON. */
export type ActivityPayload = Record<string, string | number | boolean | null>;

export type RecordActivityInput = {
  organizationId: string;
  entityType: ActivityEntityType;
  entityId: string;
  /** Quem fez a ação. Nulo para envio público ou ação do sistema. */
  actorId?: string | null;
  action: ActivityAction;
  payload?: ActivityPayload;
};

export function isActivityAction(value: string): value is ActivityAction {
  return (ACTIVITY_ACTIONS as readonly string[]).includes(value);
}
