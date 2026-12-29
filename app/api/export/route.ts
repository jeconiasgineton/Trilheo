import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { exportCsv, ExportError, parseExportKind } from "@/lib/modules/export";
import { canViewTarget } from "@/lib/modules/workspace/access";

export const dynamic = "force-dynamic";

/** GET /api/export?type=tasks|ideas|business-cases|benefits&id=…&sep=; */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return new Response("Sessão expirada. Faça login novamente.", { status: 401 });
  }
  if (!can(session.user.role, "export:data")) {
    return new Response("Sem permissão para exportar.", { status: 403 });
  }

  const url = new URL(req.url);
  const kind = parseExportKind(url.searchParams.get("type"));
  if (!kind) {
    return new Response("Tipo de exportação inválido.", { status: 400 });
  }
  const sep = url.searchParams.get("sep") === "," ? "," : ";";
  const id = url.searchParams.get("id") ?? undefined;

  // Tarefas de um workflow: só para quem vê o workspace dele (senão, 404 como "não existe").
  if (kind === "tasks" && id) {
    const viewer = { userId: session.user.id, role: session.user.role };
    if (!(await canViewTarget(session.user.organizationId, viewer, { workflowId: id }))) {
      return new Response("Não encontrado ou fora da sua organização.", { status: 404 });
    }
  }

  try {
    const { filename, body } = await exportCsv(session.user.organizationId, kind, { sep, id });
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof ExportError) {
      return new Response(err.message, { status: 400 });
    }
    if ((err as { code?: unknown }).code === "NOT_FOUND") {
      return new Response("Não encontrado ou fora da sua organização.", { status: 404 });
    }
    console.error("[export] falha ao gerar CSV", err);
    return new Response("Falha ao gerar a exportação.", { status: 500 });
  }
}
