/**
 * "Projeto concluído" (fase 6): existe ao menos uma tarefa na lista e TODAS
 * as tarefas (inclusive subtarefas) estão em `done`. Pura, sem banco.
 */
export function isProjectConcluded(tasks: { status: string }[]): boolean {
  return tasks.length > 0 && tasks.every((t) => t.status === "done");
}
