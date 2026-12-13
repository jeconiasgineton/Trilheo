import { NextResponse } from "next/server";
import { dispatchPendingDeliveries } from "@/lib/modules/webhook/service";

/**
 * Reenvia entregas PENDING que não foram enviadas logo após a mutação (ex.: o
 * endpoint estava fora do ar ou o limite de tempo do envio inline estourou).
 * Mesmo padrão de autenticação do cron de workflows.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const result = await dispatchPendingDeliveries({ limit: 50, timeoutMs: 4000 });
  return NextResponse.json(result);
}
