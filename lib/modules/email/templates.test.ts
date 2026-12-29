import { describe, expect, it } from "vitest";
import {
  emailVerificationContent,
  invitationEmailContent,
  invitationEmailSubject,
} from "./templates";

describe("invitationEmailSubject", () => {
  it("inclui o nome da organização", () => {
    expect(invitationEmailSubject("Acme")).toBe("Você foi convidado para Acme no Trilheo");
  });
});

describe("invitationEmailContent", () => {
  it("inclui quem convidou, a organização e o link de aceite, no texto e no html", () => {
    const { html, text } = invitationEmailContent({
      organizationName: "Acme",
      inviterName: "Marina",
      acceptUrl: "https://trilheo.com/convite/abc",
      expiresInDays: 7,
    });
    expect(text).toContain("Marina");
    expect(text).toContain("Acme");
    expect(text).toContain("https://trilheo.com/convite/abc");
    expect(html).toContain("https://trilheo.com/convite/abc");
  });

  it("escapa HTML no nome da organização e de quem convidou", () => {
    const { html } = invitationEmailContent({
      organizationName: "<script>alert(1)</script>",
      inviterName: "<b>x</b>",
      acceptUrl: "https://trilheo.com/convite/abc",
      expiresInDays: 7,
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;b&gt;");
  });
});

describe("emailVerificationContent", () => {
  it("inclui o link de confirmação e o prazo", () => {
    const { text } = emailVerificationContent({ name: "Ana", verifyUrl: "https://trilheo.com/verificar-email/t", expiresInHours: 24 });
    expect(text).toContain("https://trilheo.com/verificar-email/t");
    expect(text).toContain("24 horas");
  });
});
