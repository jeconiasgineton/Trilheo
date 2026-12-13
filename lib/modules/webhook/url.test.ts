import { describe, expect, it } from "vitest";
import { validateWebhookUrl } from "./url";

describe("validateWebhookUrl", () => {
  it("aceita HTTPS com domínio público", () => {
    expect(validateWebhookUrl("https://integracao.exemplo.com.br/trilheo")).toBeNull();
  });

  it("recusa HTTP, endereço inválido e vazio", () => {
    expect(validateWebhookUrl("http://exemplo.com.br/hook")).toMatch(/HTTPS/);
    expect(validateWebhookUrl("não é url")).toMatch(/inválido/);
    expect(validateWebhookUrl("   ")).toMatch(/Informe/);
  });

  it("recusa rede local e interna", () => {
    expect(validateWebhookUrl("https://localhost/hook")).toMatch(/locais/);
    expect(validateWebhookUrl("https://servico.local/hook")).toMatch(/locais/);
    expect(validateWebhookUrl("https://127.0.0.1/hook")).toMatch(/interna/);
    expect(validateWebhookUrl("https://10.0.0.5/hook")).toMatch(/interna/);
    expect(validateWebhookUrl("https://192.168.1.10/hook")).toMatch(/interna/);
    expect(validateWebhookUrl("https://172.20.0.1/hook")).toMatch(/interna/);
    expect(validateWebhookUrl("https://169.254.169.254/latest")).toMatch(/interna/);
    expect(validateWebhookUrl("https://[::1]/hook")).toMatch(/IP/);
  });

  it("recusa usuário e senha no endereço", () => {
    expect(validateWebhookUrl("https://user:senha@exemplo.com.br/hook")).toMatch(/usuário/);
  });

  it("recusa endereço longo demais", () => {
    expect(validateWebhookUrl("https://exemplo.com.br/" + "a".repeat(2100))).toMatch(/longo/);
  });
});
