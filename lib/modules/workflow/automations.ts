/**
 * Regras puras das automações (fase b). Sem banco: testáveis isoladamente.
 */

export const TRIGGER_TYPES = ["FIELD_VALUE", "STAGE_ENTERED", "CASE_IDLE"] as const;
export const ACTION_TYPES = ["MOVE_CASE", "NOTIFY", "FLAG"] as const;
export const FLAG_COLORS = ["red", "amber", "green", "blue"] as const;
export type FlagColor = (typeof FLAG_COLORS)[number];

export type FieldOp = "eq" | "neq" | "gt" | "lt";
export type FieldValue = string | number | boolean;

/** Ops válidos por tipo de campo. YES_NO e escolha só comparam igualdade. */
export const OPS_BY_FIELD_TYPE: Record<string, FieldOp[]> = {
  YES_NO: ["eq", "neq"],
  SINGLE_CHOICE: ["eq", "neq"],
  NUMBER: ["eq", "neq", "gt", "lt"],
};

/**
 * Compara a resposta de um campo com o valor configurado.
 * Campo sem resposta nunca casa (nem `neq`): evita disparar automação
 * por campo opcional que o usuário deixou em branco.
 */
export function fieldMatches(op: FieldOp, actual: unknown, expected: FieldValue): boolean {
  if (actual === undefined || actual === null || actual === "") return false;
  switch (op) {
    case "eq":
      return sameValue(actual, expected);
    case "neq":
      return !sameValue(actual, expected);
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
  }
}

function sameValue(actual: unknown, expected: FieldValue): boolean {
  if (typeof expected === "number") return Number(actual) === expected && typeof actual !== "boolean";
  return actual === expected;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Caso parado: está na etapa desde `enteredAt` há pelo menos `days` dias. */
export function isIdleFor(enteredAt: Date, now: Date, days: number): boolean {
  return now.getTime() - enteredAt.getTime() >= days * DAY_MS;
}

/** Chave de execução para o caso parado: uma vez por entrada na etapa. */
export function idleTriggerKey(enteredAt: Date): string {
  return `tempo:${enteredAt.toISOString()}`;
}
