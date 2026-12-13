/**
 * Consulta da busca global (fase 8). Puro: valida e separa os termos.
 * Busca por texto simples: cada termo precisa aparecer no texto (E lógico),
 * sem diferenciar maiúsculas. Sem busca semântica.
 */
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;
export const SEARCH_MAX_TERMS = 5;

/** Retorna os termos, ou null quando a consulta é curta demais para buscar. */
export function parseSearchQuery(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  const text = raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_CHARS);
  if (text.length < SEARCH_MIN_CHARS) return null;
  return text.split(" ").slice(0, SEARCH_MAX_TERMS);
}
