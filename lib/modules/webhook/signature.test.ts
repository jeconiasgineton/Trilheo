import { describe, expect, it } from "vitest";
import { generateWebhookSecret, signPayload, verifySignature } from "./signature";

const SECRET = "whsec_teste";
const BODY = JSON.stringify({ event: "task.created", data: { id: "t1" } });
const NOW = 1_800_000_000;

describe("assinatura de webhooks", () => {
  it("assinatura válida é aceita", () => {
    const header = signPayload(SECRET, NOW, BODY);
    expect(verifySignature(SECRET, header, BODY, NOW)).toBe(true);
  });

  it("corpo alterado é recusado", () => {
    const header = signPayload(SECRET, NOW, BODY);
    const tampered = BODY.replace("t1", "t2");
    expect(verifySignature(SECRET, header, tampered, NOW)).toBe(false);
  });

  it("segredo errado é recusado", () => {
    const header = signPayload("whsec_outro", NOW, BODY);
    expect(verifySignature(SECRET, header, BODY, NOW)).toBe(false);
  });

  it("envio antigo, fora da tolerância, é recusado", () => {
    const header = signPayload(SECRET, NOW, BODY);
    expect(verifySignature(SECRET, header, BODY, NOW + 301)).toBe(false);
    expect(verifySignature(SECRET, header, BODY, NOW + 300)).toBe(true);
  });

  it("cabeçalho ausente ou malformado é recusado", () => {
    expect(verifySignature(SECRET, null, BODY, NOW)).toBe(false);
    expect(verifySignature(SECRET, "v1=abc", BODY, NOW)).toBe(false);
    expect(verifySignature(SECRET, `t=${NOW}`, BODY, NOW)).toBe(false);
    expect(verifySignature(SECRET, `t=${NOW},v1=zz`, BODY, NOW)).toBe(false);
  });

  it("segredos gerados têm prefixo e tamanho esperados", () => {
    const s = generateWebhookSecret();
    expect(s.startsWith("whsec_")).toBe(true);
    expect(s.length).toBeGreaterThan(30);
    expect(generateWebhookSecret()).not.toBe(s);
  });
});
