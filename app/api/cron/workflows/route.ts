import { NextResponse } from "next/server";
import { runIdleAutomations } from "@/lib/modules/workflow/service";

/**
 * Agendador das automações de "caso parado". Chamado pelo cron da Vercel
 * (vercel.json). A Vercel envia `Authorization: Bearer ${CRON_SECRET}`;
 * sem o segredo configurado, a rota recusa tudo.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const result = await runIdleAutomations(new Date());
  return NextResponse.json(result);
}
