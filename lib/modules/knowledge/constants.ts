/** Encerramento de projeto (fase 6). Resultado em texto curto, para filtro e exibição. */
export const PROJECT_OUTCOMES = ["ATINGIDO", "PARCIAL", "NAO_ATINGIDO"] as const;
export type ProjectOutcome = (typeof PROJECT_OUTCOMES)[number];

export const PROJECT_OUTCOME_LABELS: Record<ProjectOutcome, string> = {
  ATINGIDO: "Atingido",
  PARCIAL: "Parcial",
  NAO_ATINGIDO: "Não atingido",
};

export function isProjectOutcome(value: string): value is ProjectOutcome {
  return (PROJECT_OUTCOMES as readonly string[]).includes(value);
}
