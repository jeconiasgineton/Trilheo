/**
 * Templates de e-mail — funções puras (sem SDK, sem I/O), seguras
 * para importar de qualquer lugar. Toda string interpolada que pode
 * conter texto livre (nomes, organização) passa por `escapeHtml`.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:#0f172a;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none;">${label}</a>`;

/** Convite: quem recebe cria a própria senha no link de aceite. */
export function invitationEmailSubject(organizationName: string): string {
  return `Você foi convidado para ${organizationName} no Trilheo`;
}

export function invitationEmailContent(params: {
  organizationName: string;
  inviterName: string;
  acceptUrl: string;
  expiresInDays: number;
}): { html: string; text: string } {
  const organizationName = escapeHtml(params.organizationName);
  const inviterName = escapeHtml(params.inviterName);
  const acceptUrl = escapeHtml(params.acceptUrl);

  const html = `
    <div style="font-family: -apple-system, Segoe UI, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #111;">
      <h2 style="margin-bottom: 4px;">Você foi convidado para ${organizationName}</h2>
      <p style="color: #444;">${inviterName} convidou você para usar o Trilheo. Crie sua conta e defina sua senha pelo link abaixo.</p>
      <p style="margin: 20px 0;">${button(acceptUrl, "Aceitar convite")}</p>
      <p style="color: #888; font-size: 12px;">O link vale por ${params.expiresInDays} dias. Se você não esperava este convite, pode ignorar este e-mail.</p>
    </div>
  `.trim();

  const text = [
    `${params.inviterName} convidou você para ${params.organizationName} no Trilheo.`,
    ``,
    `Crie sua conta e defina sua senha: ${params.acceptUrl}`,
    ``,
    `O link vale por ${params.expiresInDays} dias. Se você não esperava este convite, pode ignorar este e-mail.`,
  ].join("\n");

  return { html, text };
}

/** Confirmação de e-mail, enviada a toda conta nova. */
export const EMAIL_VERIFICATION_SUBJECT = "Confirme seu e-mail no Trilheo";

export function emailVerificationContent(params: {
  name: string | null;
  verifyUrl: string;
  expiresInHours: number;
}): { html: string; text: string } {
  const greeting = params.name ? `Olá, ${escapeHtml(params.name)}!` : "Olá!";
  const verifyUrl = escapeHtml(params.verifyUrl);

  const html = `
    <div style="font-family: -apple-system, Segoe UI, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #111;">
      <h2 style="margin-bottom: 4px;">${greeting}</h2>
      <p style="color: #444;">Confirme seu e-mail para começar a usar o Trilheo.</p>
      <p style="margin: 20px 0;">${button(verifyUrl, "Confirmar e-mail")}</p>
      <p style="color: #888; font-size: 12px;">O link vale por ${params.expiresInHours} horas.</p>
    </div>
  `.trim();

  const text = [
    params.name ? `Olá, ${params.name}!` : "Olá!",
    ``,
    `Confirme seu e-mail para começar a usar o Trilheo: ${params.verifyUrl}`,
    ``,
    `O link vale por ${params.expiresInHours} horas.`,
  ].join("\n");

  return { html, text };
}
