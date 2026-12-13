import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/modules/api/errors";
import { parseBearerToken } from "@/lib/modules/api/keys";
import { authenticateApiKey, listBusinessCasesForApi } from "@/lib/modules/api/service";

export const dynamic = "force-dynamic";

/** Lista os Business Cases da organização da chave (escopo READ ou WRITE). */
export async function GET(request: Request) {
  try {
    const auth = await authenticateApiKey(parseBearerToken(request.headers.get("authorization")), "GET");
    const data = await listBusinessCasesForApi(auth.organizationId);
    return NextResponse.json({ data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
