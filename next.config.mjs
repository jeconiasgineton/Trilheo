/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: {
      // Padrão do Next é 1 MB. Coletas com fotos (base64) chegam a vários MB;
      // o limite de bytes por envio está em SUBMISSION_MAX_BYTES (forms/constants).
      bodySizeLimit: "8mb",
    },
  },
};
export default nextConfig;
