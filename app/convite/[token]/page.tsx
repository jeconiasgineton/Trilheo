import Link from "next/link";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { db } from "@/lib/db";
import { findInvitationByToken } from "@/lib/modules/invitation/service";
import { AcceptInvitationButton } from "./accept-invitation-button";
import { InviteSignupForm } from "./invite-signup-form";

const MESSAGES = {
  invalid: "Este link de convite não é válido.",
  expired: "Este convite expirou. Peça um novo convite a quem convidou você.",
  used: "Este convite já foi aceito.",
  revoked: "Este convite foi cancelado por quem o enviou.",
} as const;

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted p-4">
      <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-6 shadow-raised">
        <h1 className="text-lg font-semibold tracking-tight">Trilheo</h1>
        {children}
      </div>
    </main>
  );
}

export default async function InvitePage({ params }: { params: { token: string } }) {
  const { status, invitation } = await findInvitationByToken(params.token);
  if (status !== "valid" || !invitation) {
    return (
      <Card>
        <p className="text-sm text-muted-foreground">{MESSAGES[status === "valid" ? "invalid" : status]}</p>
        <Link href="/login" className="text-sm font-medium text-primary hover:underline">
          Ir para o login
        </Link>
      </Card>
    );
  }

  const organizationName = invitation.organization.name;
  const session = await getServerSession(authOptions);

  if (session?.user) {
    if (session.user.email?.toLowerCase() === invitation.email) {
      return (
        <Card>
          <p className="text-sm text-muted-foreground">
            Você foi convidado para <strong className="text-foreground">{organizationName}</strong>. Ao aceitar, você entra
            como convidado.
          </p>
          <AcceptInvitationButton token={params.token} organizationSlug={invitation.organization.slug} />
        </Card>
      );
    }
    return (
      <Card>
        <p className="text-sm text-muted-foreground">
          Este convite é para <strong className="text-foreground">{invitation.email}</strong>, mas você está logado com
          outra conta. Saia da conta atual e abra o convite de novo.
        </p>
      </Card>
    );
  }

  const existing = await db.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
  if (existing) {
    return (
      <Card>
        <p className="text-sm text-muted-foreground">
          Já existe uma conta com <strong className="text-foreground">{invitation.email}</strong>. Entre com ela e abra
          este link de novo para aceitar o convite.
        </p>
        <Link href="/login" className="inline-block text-sm font-medium text-primary hover:underline">
          Entrar
        </Link>
      </Card>
    );
  }

  return (
    <Card>
      <InviteSignupForm token={params.token} email={invitation.email} organizationName={organizationName} />
    </Card>
  );
}
