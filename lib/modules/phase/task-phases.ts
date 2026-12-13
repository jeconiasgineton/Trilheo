/**
 * Fases padrão de uma lista de tarefas. O `semantic` de cada fase é o status
 * que ela representa; `Task.status` continua espelhando esse valor enquanto a
 * migração de fases durar.
 */
export const DEFAULT_TASK_PHASES = [
  { semantic: "backlog", name: "Backlog", isFinal: false },
  { semantic: "todo", name: "A Fazer", isFinal: false },
  { semantic: "in_progress", name: "Em Andamento", isFinal: false },
  { semantic: "review", name: "Revisão", isFinal: false },
  { semantic: "done", name: "Concluído", isFinal: true },
] as const;

const LEGACY_STATUSES = ["backlog", "todo", "in_progress", "review", "done"] as const;

/**
 * Status que a tarefa grava quando está numa fase. Fases personalizadas
 * contam como "em andamento" para API, exportação e webhooks.
 */
export function statusForPhase(semantic: string): string {
  return (LEGACY_STATUSES as readonly string[]).includes(semantic) ? semantic : "in_progress";
}

/** Normaliza nome de fase para comparar duplicatas (sem espaços nas pontas, sem caixa). */
export function normalizePhaseName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
