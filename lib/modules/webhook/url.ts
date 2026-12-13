/**
 * Validação do endereço do webhook (fase 11). Só HTTPS, sem rede interna nem
 * endereço literal. Não resolve DNS: um nome público que aponte para rede
 * interna ainda precisaria de checagem na entrega (fora desta fase).
 */
export const WEBHOOK_URL_MAX_LENGTH = 2048;

function isPrivateIPv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Mensagem de erro em português, ou null se o endereço é aceitável. */
export function validateWebhookUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Informe o endereço do webhook.";
  if (value.length > WEBHOOK_URL_MAX_LENGTH) return "Endereço muito longo.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Endereço inválido.";
  }
  if (url.protocol !== "https:") return "O webhook precisa usar HTTPS.";
  if (url.username || url.password) return "Não use usuário e senha no endereço.";
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return "Endereços locais não são aceitos.";
  }
  if (host.includes(":") || host.startsWith("[")) return "Endereços IP não são aceitos; use um domínio.";
  if (!host.includes(".")) return "Use um endereço com domínio completo.";
  if (isPrivateIPv4(host)) return "Endereços de rede interna não são aceitos.";
  return null;
}
