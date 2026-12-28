// Migrações no build: só em produção. Previews compartilham o banco de produção,
// e dois builds rodando `prisma migrate deploy` ao mesmo tempo disputam o bloqueio
// consultivo do PostgreSQL (P1002) e derrubam o deploy.
import { spawnSync } from "node:child_process";

const env = process.env.VERCEL_ENV;
if (env && env !== "production") {
  console.log(`Migrações ignoradas no ambiente "${env}" (rodam no build de produção).`);
  process.exit(0);
}

const result = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
