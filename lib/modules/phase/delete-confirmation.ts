/**
 * Confirmação antes de excluir uma fase. Puro (sem banco): o servidor monta o
 * resumo e a tela só decide se o botão de excluir pode ser liberado.
 */
export type PhaseDeleteSummary = {
  phaseName: string;
  /** Motivo pelo qual a exclusão não é possível. Quando preenchido, nada pode ser confirmado. */
  blockedReason: string | null;
  /** Quantidade de itens que estão nesta fase, e o nome desses itens no plural. */
  itemCount: number;
  itemLabel: string;
  /** Efeitos colaterais que a pessoa precisa conhecer antes de confirmar. */
  consequences: string[];
};

/**
 * Libera a exclusão só quando a fase pode ser excluída e a pessoa digitou o
 * nome exato da fase. Comparação ignora espaços nas pontas, mas não maiúsculas.
 */
export function canConfirmPhaseDelete(summary: PhaseDeleteSummary, typedName: string): boolean {
  if (summary.blockedReason) return false;
  return typedName.trim() === summary.phaseName.trim() && summary.phaseName.trim().length > 0;
}
