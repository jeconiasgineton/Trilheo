/**
 * Regras puras das automações. Sem banco: testáveis isoladamente.
 */

export const TRIGGER_TYPES = ["FIELD_VALUE", "STAGE_ENTERED", "CASE_IDLE"] as const;
export const ACTION_TYPES = ["MOVE_CASE", "NOTIFY", "FLAG"] as const;
export const FLAG_COLORS = ["red", "amber", "green", "blue"] as const;
export type FlagColor = (typeof FLAG_COLORS)[number];

/** Operadores de comparação (precisam de um valor ou de outro campo). */
export const COMPARE_OPS = ["eq", "neq", "gt", "lt", "contains", "notContains"] as const;
/** Operadores de presença (quando não há valor de comparação). */
export const PRESENCE_OPS = ["filled", "empty"] as const;
export const FIELD_OPS = [...COMPARE_OPS, ...PRESENCE_OPS] as const;
export type FieldOp = (typeof FIELD_OPS)[number];
export type FieldValue = string | number | boolean;

const COMPARE: FieldOp[] = [...COMPARE_OPS];
const PRESENCE: FieldOp[] = [...PRESENCE_OPS];

/** Operadores válidos por tipo de campo. */
export const OPS_BY_FIELD_TYPE: Record<string, FieldOp[]> = {
  TEXT: ["eq", "neq", "contains", "notContains", ...PRESENCE],
  NUMBER: ["eq", "neq", "gt", "lt", ...PRESENCE],
  DATE: ["eq", "neq", "gt", "lt", ...PRESENCE],
  YES_NO: ["eq", "neq", ...PRESENCE],
  SINGLE_CHOICE: ["eq", "neq", ...PRESENCE],
  MULTI_CHOICE: ["contains", "notContains", ...PRESENCE],
  PHOTO: [...PRESENCE],
  SIGNATURE: [...PRESENCE],
};

export function isCompareOp(op: FieldOp): boolean {
  return (COMPARE as string[]).includes(op);
}

/** Valor preenchido: nem vazio, nem nulo, nem lista vazia. */
export function isFilled(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

/**
 * Avalia um operador sobre a resposta do campo.
 * - Presença (`filled`/`empty`) ignora `expected`.
 * - Comparação exige resposta no campo e no valor/campo comparado: se o
 *   outro lado não estiver preenchido, nada casa (nem `neq`).
 */
export function fieldMatches(op: FieldOp, actual: unknown, expected?: unknown): boolean {
  const filled = isFilled(actual);
  if (op === "filled") return filled;
  if (op === "empty") return !filled;
  if (!filled || !isFilled(expected)) return false;
  switch (op) {
    case "eq":
      return sameValue(actual, expected);
    case "neq":
      return !sameValue(actual, expected);
    case "gt":
      return compareOrder(actual, expected) > 0;
    case "lt":
      return compareOrder(actual, expected) < 0;
    case "contains":
      return containsValue(actual, expected);
    case "notContains":
      return !containsValue(actual, expected);
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "boolean" || typeof b === "boolean") return a === b;
  if (typeof a === "number" && typeof b === "number") return a === b;
  return String(a).trim() === String(b).trim();
}

/** Ordem para números e datas (AAAA-MM-DD ordena como texto). NaN quando não é comparável. */
function compareOrder(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  return Number.NaN;
}

function containsValue(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) return actual.some((item) => sameValue(item, expected));
  if (typeof actual === "string") return actual.toLowerCase().includes(String(expected).trim().toLowerCase());
  return false;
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

/** Etapa onde o gatilho é avaliado (todos os tipos guardam `stageId`). */
export function originStageIdOf(triggerConfig: unknown): string | undefined {
  const stageId = (triggerConfig as { stageId?: unknown } | null)?.stageId;
  return typeof stageId === "string" ? stageId : undefined;
}

/**
 * A nova ordem tem exatamente os mesmos ids que a lista atual: sem faltar, sem sobrar
 * e sem repetir. Usado ao reordenar as regras de uma etapa.
 */
export function isPermutationOf(current: readonly string[], ordered: readonly string[]): boolean {
  if (current.length !== ordered.length) return false;
  const currentSet = new Set(current);
  const orderedSet = new Set(ordered);
  if (orderedSet.size !== ordered.length) return false;
  return ordered.every((id) => currentSet.has(id));
}

// ── Condições compostas (fase d) ─────────────────────────────────────

export const COMBINATORS = ["AND", "OR"] as const;
export type Combinator = (typeof COMBINATORS)[number];
export const MAX_CONDITIONS = 5;

/** Uma condição de um gatilho de campo: campo, operador e valor fixo ou outro campo do mesmo formulário. */
export type StoredCondition = {
  fieldId: string;
  op: FieldOp;
  value?: FieldValue;
  otherFieldId?: string;
};

export type FieldTrigger = {
  stageId: string;
  templateId: string;
  combinator: Combinator;
  conditions: StoredCondition[];
};

/**
 * Lê a configuração de um gatilho de campo nas duas formas: a lista de condições (atual)
 * e a condição única (regras criadas antes da fase d). A condição única vira uma lista de uma.
 */
export function fieldTriggerOf(config: unknown): FieldTrigger {
  const c = config as Record<string, unknown>;
  if (Array.isArray(c.conditions)) {
    return {
      stageId: String(c.stageId),
      templateId: String(c.templateId),
      combinator: c.combinator === "OR" ? "OR" : "AND",
      conditions: c.conditions as StoredCondition[],
    };
  }
  const single: StoredCondition = { fieldId: String(c.fieldId), op: c.op as FieldOp };
  if (c.value !== undefined) single.value = c.value as FieldValue;
  if (c.otherFieldId !== undefined) single.otherFieldId = String(c.otherFieldId);
  return {
    stageId: String(c.stageId),
    templateId: String(c.templateId),
    combinator: "AND",
    conditions: [single],
  };
}

/** Uma condição bate com as respostas do envio. */
export function conditionMatches(condition: StoredCondition, answers: Record<string, unknown>): boolean {
  const expected = condition.otherFieldId !== undefined ? answers[condition.otherFieldId] : condition.value;
  return fieldMatches(condition.op, answers[condition.fieldId], expected);
}

/** E: todas as condições batem. OU: pelo menos uma. Sem condições, nunca dispara. */
export function conditionsMatch(
  conditions: readonly StoredCondition[],
  combinator: Combinator,
  answers: Record<string, unknown>,
): boolean {
  if (conditions.length === 0) return false;
  return combinator === "OR"
    ? conditions.some((c) => conditionMatches(c, answers))
    : conditions.every((c) => conditionMatches(c, answers));
}
