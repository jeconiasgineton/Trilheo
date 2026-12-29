import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { db } from "@/lib/db";
import { ResendVerification } from "./resend-verification";

/** Tela para quem ainda não confirmou o e-mail. Sem sessão, volta ao login. */
export default async function PendingVerificationPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, emailVerifiedAt: true },
  });
  if (!user) redirect("/login");
  if (user.emailVerifiedAt) redirect(`/${session.user.organizationSlug}`);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6 shadow-raised">
        <h1 className="text-lg font-semibold tracking-tight">Confirme seu e-mail</h1>
        <p className="text-sm text-muted-foreground">
          Enviamos um link de confirmação para <strong className="text-foreground">{user.email}</strong>. Abra o link
          para liberar o painel.
        </p>
        <ResendVerification />
      </div>
    </main>
  );
}
