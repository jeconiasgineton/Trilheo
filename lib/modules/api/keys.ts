import { createHash, randomBytes } from "crypto";

/**
 * Chaves de API (fase 11). A chave completa aparece uma única vez, na criação;
 * o banco guarda só o hash SHA-256 e um prefixo para reconhecer a chave.
 */
export const API_KEY_PREFIX = "trk_";
export const API_SCOPES = ["READ", "WRITE"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const API_SCOPE_LABELS: Record<ApiScope, string> = {
  READ: "Somente leitura",
  WRITE: "Leitura e escrita",
};

export function generateApiKey(): { key: string; prefix: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, 12) };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Extrai a chave de "Authorization: Bearer <chave>". Null se o formato não bater. */
export function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  return match[1].startsWith(API_KEY_PREFIX) ? match[1] : null;
}

/** Leitura vale para GET/HEAD; escrita vale para qualquer método. */
export function scopeAllowsMethod(scope: ApiScope, method: string): boolean {
  if (scope === "WRITE") return true;
  const m = method.toUpperCase();
  return m === "GET" || m === "HEAD";
}
