import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { listProblemTypes, listRetrospectives } from "@/lib/modules/knowledge/service";
import { PROJECT_OUTCOME_LABELS, isProjectOutcome } from "@/lib/modules/knowledge/constants";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

const OUTCOME_CLASS: Record<string, string> = {
  ATINGIDO: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100",
  PARCIAL: "bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100",
  NAO_ATINGIDO: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100",
};

export default async function KnowledgePage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { q?: string; tipo?: string; board?: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    redirect("/login");
  }
  const orgId = session.user.organizationId;
  const q = searchParams.q?.trim() || "";
  const tipo = searchParams.tipo?.trim() || "";
  const board = searchParams.board?.trim() || "";

  const [items, problemTypes] = await Promise.all([
    listRetrospectives(orgId, { q, problemType: tipo || null, boardId: board || null }),
    listProblemTypes(orgId),
  ]);

  const hasFilter = Boolean(q || tipo || board);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Conhecimento</h1>
        <p className="text-sm text-muted-foreground">
          Lições aprendidas dos projetos encerrados. Use a busca para ver o que já funcionou ou não em projetos parecidos.
        </p>
      </div>

      <form method="GET" className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[2fr_1fr_auto]">
        <div className="space-y-1">
          <label htmlFor="q" className="text-sm font-medium">Buscar</label>
          <Input id="q" name="q" defaultValue={q} placeholder="Texto nas lições ou no título do projeto" />
        </div>
        <div className="space-y-1">
          <label htmlFor="tipo" className="text-sm font-medium">Tipo de problema</label>
          <Select id="tipo" name="tipo" defaultValue={tipo}>
            <option value="">Todos</option>
            {problemTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-end gap-2">
          <input type="hidden" name="board" value={board} />
          <Button type="submit">Filtrar</Button>
          {hasFilter && (
            <Link href={`/${params.orgSlug}/knowledge`} className="self-center text-sm text-primary hover:underline">
              Limpar
            </Link>
          )}
        </div>
      </form>

      {items.length === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {hasFilter
            ? "Nenhum encerramento encontrado com esses filtros."
            : "Nenhum projeto encerrado ainda. Quando um projeto tiver todas as tarefas concluídas, o gestor pode encerrá-lo na tela da lista."}
        </p>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => (
            <li key={item.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${OUTCOME_CLASS[item.outcome] ?? ""}`}
                >
                  {isProjectOutcome(item.outcome) ? PROJECT_OUTCOME_LABELS[item.outcome] : item.outcome}
                </span>
                {item.problemType && (
                  <span className="rounded bg-muted px-2 py-0.5 text-xs">{item.problemType}</span>
                )}
                <h2 className="text-base font-semibold tracking-tight">{item.businessCase.title}</h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Lista: {item.workflow.name} · Encerrado em {item.closedAt.toLocaleDateString("pt-BR")}
                {item.closedBy ? ` por ${item.closedBy.name ?? item.closedBy.email}` : ""}
              </p>
              <dl className="grid gap-3 md:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">O que funcionou</dt>
                  <dd className="text-sm whitespace-pre-line">{item.whatWorked}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">O que não funcionou</dt>
                  <dd className="text-sm whitespace-pre-line">{item.whatDidnt}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">O que replicar</dt>
                  <dd className="text-sm whitespace-pre-line">{item.replicate}</dd>
                </div>
              </dl>
              <Link
                href={`/${params.orgSlug}/innovation/${item.businessCase.idea.boardId}/idea/${item.businessCase.idea.id}`}
                className="text-sm text-primary hover:underline"
              >
                Ver ideia e business case
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
