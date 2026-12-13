import { describe, expect, it } from "vitest";
import { API_RATE_WINDOW_MS, isWebhookEvent, rateWindowStart } from "./events";

describe("eventos e janela de limite", () => {
  it("reconhece só os eventos publicados", () => {
    expect(isWebhookEvent("business_case.approved")).toBe(true);
    expect(isWebhookEvent("task.deleted")).toBe(false);
  });

  it("a janela começa no minuto inteiro e muda a cada minuto", () => {
    const t = new Date("2026-12-13T10:00:45.000Z");
    expect(rateWindowStart(t).toISOString()).toBe("2026-12-13T10:00:00.000Z");
    expect(rateWindowStart(new Date("2026-12-13T10:01:00.000Z")).toISOString()).toBe("2026-12-13T10:01:00.000Z");
    expect(API_RATE_WINDOW_MS).toBe(60_000);
  });
});
