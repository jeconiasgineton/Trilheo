import { describe, expect, it } from "vitest";
import { parseSearchQuery, SEARCH_MAX_CHARS } from "./query";

describe("parseSearchQuery", () => {
  it("rejeita consulta vazia ou com menos de 2 caracteres", () => {
    expect(parseSearchQuery(undefined)).toBeNull();
    expect(parseSearchQuery("")).toBeNull();
    expect(parseSearchQuery("   ")).toBeNull();
    expect(parseSearchQuery("a")).toBeNull();
    expect(parseSearchQuery(" a ")).toBeNull();
  });

  it("separa termos e colapsa espaços", () => {
    expect(parseSearchQuery("  painel   de inovação ")).toEqual(["painel", "de", "inovação"]);
  });

  it("limita o tamanho e o número de termos", () => {
    expect(parseSearchQuery("x".repeat(500))).toEqual(["x".repeat(SEARCH_MAX_CHARS)]);
    expect(parseSearchQuery("um dois tres quatro cinco seis sete")).toHaveLength(5);
  });
});
