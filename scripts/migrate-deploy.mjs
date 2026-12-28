// Migrações no build: só em produção, e só quando há migração pendente.
// Previews e produção compartilham o banco; `migrate deploy` pega um bloqueio
// consultivo do PostgreSQL, e quando outra sessão o segura dá P1002 (timeout).
import { spawnSync } from "node:child_process";

const env = process.env.VERCEL_ENV;
if (env && env !== "production") {
  console.log(`Migrações ignoradas no ambiente "${env}" (rodam no build de produção).`);
  process.exit(0);
}

function prisma(args) {
  const r = spawnSync("npx", ["prisma", ...args], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  process.stdout.write(out);
  return { status: r.status ?? 1, out };
}

// Sem migração pendente, não há o que aplicar: não pega o bloqueio.
const status = prisma(["migrate", "status"]);
if (status.out.includes("up to date")) {
  console.log("Nenhuma migração pendente; migrate deploy não é necessário.");
  process.exit(0);
}

const MAX_ATTEMPTS = 5;
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  const deploy = prisma(["migrate", "deploy"]);
  if (deploy.status === 0) process.exit(0);
  const lockTimeout = deploy.out.includes("P1002") || deploy.out.includes("advisory");
  if (!lockTimeout || attempt === MAX_ATTEMPTS) process.exit(deploy.status);
  console.log(`Bloqueio do banco ocupado (tentativa ${attempt}/${MAX_ATTEMPTS}). Nova tentativa em 15 s.`);
  spawnSync("sleep", ["15"]);
}
