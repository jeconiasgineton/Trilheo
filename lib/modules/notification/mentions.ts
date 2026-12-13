/**
 * Menções `@nome` em comentários (fase 5). Funções puras, sem banco.
 *
 * Regras:
 * - Token é o trecho após `@`: letras, números, ponto, traço e sublinhado.
 * - Comparação ignora maiúsculas e acentos.
 * - `@nome.sobrenome`, `@sobrenome_completo` (com `.`, `_` ou `-`) e o usuário
 *   do e-mail casam com um membro pelo nome completo ou pelo e-mail.
 * - Primeiro nome sozinho casa só se for único entre os membros. Ambíguo não
 *   notifica ninguém, para não avisar a pessoa errada.
 */

export type MentionMember = { id: string; name: string | null; email: string };

export function normalizeToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/** Tokens citados no texto, normalizados e sem repetição. */
export function extractMentionTokens(body: string): string[] {
  const tokens = new Set<string>();
  const pattern = /(?:^|[\s(\[,;:])@([\p{L}\p{N}][\p{L}\p{N}._-]*)/gu;
  for (const match of body.matchAll(pattern)) {
    // Remove pontuação final que não faz parte do nome (ex.: "@Ana.").
    const raw = match[1].replace(/[._-]+$/, "");
    if (raw) tokens.add(normalizeToken(raw));
  }
  return [...tokens];
}

function firstName(name: string): string {
  return normalizeToken(name.split(/\s+/)[0] ?? "");
}

function fullSlug(name: string): string {
  return normalizeToken(name).replace(/\s+/g, ".");
}

/** Ids dos membros citados pelos tokens. Ordem de entrada preservada, sem repetição. */
export function matchMentionedMembers(tokens: string[], members: MentionMember[]): string[] {
  if (tokens.length === 0) return [];

  const firstNameCount = new Map<string, number>();
  for (const m of members) {
    if (!m.name) continue;
    const first = firstName(m.name);
    if (first) firstNameCount.set(first, (firstNameCount.get(first) ?? 0) + 1);
  }

  const wanted = new Set(tokens);
  const found = new Set<string>();
  for (const m of members) {
    const exact = new Set<string>();
    if (m.name) {
      exact.add(fullSlug(m.name));
      exact.add(normalizeToken(m.name).replace(/\s+/g, "_"));
      exact.add(normalizeToken(m.name).replace(/\s+/g, "-"));
    }
    exact.add(normalizeToken(m.email.split("@")[0] ?? ""));

    const hitExact = [...exact].some((c) => c && wanted.has(c));
    const first = m.name ? firstName(m.name) : "";
    const hitUniqueFirst = !!first && wanted.has(first) && firstNameCount.get(first) === 1;

    if (hitExact || hitUniqueFirst) found.add(m.id);
  }
  return [...found];
}
