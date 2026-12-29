import Link from "next/link";
import { consumeEmailVerification } from "@/lib/modules/auth/verification";

export default async function VerifyEmailPage({ params }: { params: { token: string } }) {
  const result = await consumeEmailVerification(params.token);
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6 shadow-raised">
        <h1 className="text-lg font-semibold tracking-tight">Trilheo</h1>
        {result.ok ? (
          <>
            <p className="text-sm text-muted-foreground">E-mail confirmado. Agora você já pode usar o Trilheo.</p>
            <Link href="/login" className="inline-block text-sm font-medium text-primary hover:underline">
              Entrar
            </Link>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {result.reason === "expired"
                ? "Este link expirou. Entre e peça um novo e-mail de confirmação."
                : "Este link de confirmação não é válido."}
            </p>
            <Link href="/verificar-email" className="inline-block text-sm font-medium text-primary hover:underline">
              Ir para a confirmação
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
