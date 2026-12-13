import { describe, expect, it } from "vitest";
import { daysSince } from "./stalled";

describe("daysSince", () => {
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);

  it("conta dias inteiros", () => {
    expect(daysSince(new Date(now - 3 * 86_400_000 - 5_000), now)).toBe(3);
  });

  it("zero para movimentação do mesmo dia", () => {
    expect(daysSince(new Date(now - 60_000), now)).toBe(0);
  });

  it("não fica negativo se a data estiver no futuro", () => {
    expect(daysSince(new Date(now + 86_400_000), now)).toBe(0);
  });
});
