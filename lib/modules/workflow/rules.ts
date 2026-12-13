/**
 * Regras puras de movimentação de casos de workflow. Sem Prisma e sem
 * sessão, para serem testadas isoladamente. O service carrega os dados,
 * chama estas funções e grava o resultado.
 *
 * Ver docs/design-workflows.md, seção "Regras de negócio no service".
 */

export type MoveRules = {
  allowBackward: boolean;
  allowSkipStages: boolean;
  allowReopen: boolean;
};

export type MoveErrorCode =
  | "UNKNOWN_STAGE"
  | "SAME_STAGE"
  | "BACKWARD_NOT_ALLOWED"
  | "SKIP_NOT_ALLOWED"
  | "REOPEN_NOT_ALLOWED";

export type MoveKind = "forward" | "skip" | "backward" | "reopen";

export type MovePlan =
  | {
      ok: true;
      kind: MoveKind;
      skipped: boolean;
      reopened: boolean;
      /**
       * Etapa cujos formulários obrigatórios precisam estar preenchidos
       * para esta movimentação: a que está sendo deixada (avanço/pulo) ou
       * a que está sendo assumida (retorno/reabertura).
       */
      gateStageId: string;
    }
  | { ok: false; code: MoveErrorCode };

export function planMove(input: {
  /** ids das etapas na ordem do fluxo (menor `order` primeiro). */
  stageIds: string[];
  currentStageId: string;
  targetStageId: string;
  completed: boolean;
  rules: MoveRules;
}): MovePlan {
  const { stageIds, currentStageId, targetStageId, completed, rules } = input;
  const ti = stageIds.indexOf(targetStageId);
  const ci = stageIds.indexOf(currentStageId);
  if (ti === -1 || ci === -1) return { ok: false, code: "UNKNOWN_STAGE" };

  if (completed) {
    if (!rules.allowReopen) return { ok: false, code: "REOPEN_NOT_ALLOWED" };
    return { ok: true, kind: "reopen", skipped: false, reopened: true, gateStageId: targetStageId };
  }

  if (ti === ci) return { ok: false, code: "SAME_STAGE" };

  if (ti < ci) {
    if (!rules.allowBackward) return { ok: false, code: "BACKWARD_NOT_ALLOWED" };
    return { ok: true, kind: "backward", skipped: false, reopened: false, gateStageId: targetStageId };
  }

  if (ti > ci + 1) {
    if (!rules.allowSkipStages) return { ok: false, code: "SKIP_NOT_ALLOWED" };
    return { ok: true, kind: "skip", skipped: true, reopened: false, gateStageId: currentStageId };
  }

  return { ok: true, kind: "forward", skipped: false, reopened: false, gateStageId: currentStageId };
}

/**
 * Formulários obrigatórios da etapa que ainda não têm envio para o caso
 * desde a última entrada nela. Retorna os `templateId` faltantes; lista
 * vazia significa que a etapa está liberada.
 */
export function missingRequiredTemplates(
  requiredTemplateIds: string[],
  submissionsSinceEntry: { templateId: string }[],
): string[] {
  const done = new Set(submissionsSinceEntry.map((s) => s.templateId));
  return requiredTemplateIds.filter((id) => !done.has(id));
}

/**
 * Chave composta do caso: valores dos campos de identificação, na ordem
 * configurada, normalizados (sem espaços nas pontas, maiúsculas, espaços
 * internos colapsados). Retorna null se algum valor estiver vazio.
 */
export function buildCaseKey(values: unknown[]): string | null {
  const parts = values.map((v) => {
    if (v === null || v === undefined) return "";
    const text = Array.isArray(v) ? v.join(",") : String(v);
    return text.trim().replace(/\s+/g, " ").toUpperCase();
  });
  if (parts.some((p) => p === "")) return null;
  return parts.join("|");
}
