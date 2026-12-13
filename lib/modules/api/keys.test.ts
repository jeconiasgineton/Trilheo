import { describe, expect, it } from "vitest";
import {
  API_KEY_PREFIX,
  generateApiKey,
  hashApiKey,
  parseBearerToken,
  scopeAllowsMethod,
} from "./keys";

describe("chaves de API", () => {
  it("gera chaves únicas com o prefixo esperado", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(a.key).not.toBe(b.key);
    expect(a.prefix).toBe(a.key.slice(0, 12));
  });

  it("o hash é estável e não contém a chave", () => {
    const { key } = generateApiKey();
    expect(hashApiKey(key)).toBe(hashApiKey(key));
    expect(hashApiKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(key)).not.toContain(key);
  });

  it("lê só o token Bearer com o prefixo da chave", () => {
    const { key } = generateApiKey();
    expect(parseBearerToken(`Bearer ${key}`)).toBe(key);
    expect(parseBearerToken(`bearer ${key}`)).toBe(key);
    expect(parseBearerToken(null)).toBeNull();
    expect(parseBearerToken("Basic abc")).toBeNull();
    expect(parseBearerToken("Bearer outra_coisa")).toBeNull();
    expect(parseBearerToken(`Bearer ${key} extra`)).toBeNull();
  });

  it("leitura não escreve; escrita faz tudo", () => {
    expect(scopeAllowsMethod("READ", "GET")).toBe(true);
    expect(scopeAllowsMethod("READ", "head")).toBe(true);
    expect(scopeAllowsMethod("READ", "POST")).toBe(false);
    expect(scopeAllowsMethod("READ", "DELETE")).toBe(false);
    expect(scopeAllowsMethod("WRITE", "POST")).toBe(true);
    expect(scopeAllowsMethod("WRITE", "PATCH")).toBe(true);
  });
});
