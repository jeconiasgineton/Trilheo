import { NextResponse } from "next/server";
import { ApiError, apiErrorResponse } from "@/lib/modules/api/errors";
import { parseBearerToken } from "@/lib/modules/api/keys";
import {
  authenticateApiKey,
  createTaskForApi,
  listTasksForApi,
} from "@/lib/modules/api/service";
import { dispatchAfterMutation } from "@/lib/modules/webhook/service";

export const dynamic = "force-dynamic";

/** Lista as tarefas de uma lista: GET /api/v1/tasks?workflowId=... (escopo READ ou WRITE). */
export async function GET(request: Request) {
  try {
    const auth = await authenticateApiKey(parseBearerToken(request.headers.get("authorization")), "GET");
    const workflowId = new URL(request.url).searchParams.get("workflowId");
    if (!workflowId) throw new ApiError("Informe workflowId na consulta.", "VALIDATION");
    const data = await listTasksForApi(auth.organizationId, workflowId);
    return NextResponse.json({ data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

/** Cria uma tarefa: POST /api/v1/tasks (escopo WRITE). */
export async function POST(request: Request) {
  try {
    const auth = await authenticateApiKey(parseBearerToken(request.headers.get("authorization")), "POST");
    const body: unknown = await request.json().catch(() => null);
    if (body === null) throw new ApiError("Envie o corpo em JSON.", "VALIDATION");
    const task = await createTaskForApi(auth.organizationId, body);
    await dispatchAfterMutation(auth.organizationId);
    return NextResponse.json({ data: task }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
