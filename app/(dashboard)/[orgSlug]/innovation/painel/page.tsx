import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { getPainelData } from "@/lib/modules/innovation/service";
import type { PipelineStageSummary } from "@/lib/modules/innovation/painel";

export const dynamic = "force-dynamic";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const num = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${num.format(value)}%`;
}

function formatDays(value: number | null): string {
  if (value === null) return "—";
  const rounded = Math.round(value);
  return `${rounded} ${rounded === 1 ? "dia" : "dias"}`;
}

const MONTH_ABBR = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-03" -> "mar/2026". Formato manual para não depender do locale do navegador. */
function formatMonthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_ABBR[month - 1]}/${year}`;
}

export default async function InnovationPainelPage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { board?: string; de?: string; ate?: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    redirect("/login");
  }

  const data = await getPainelData(session.user.organizationId, {
    boardId: searchParams.board ?? null,
    fromParam: searchParams.de ?? null,
    toParam: searchParams.ate ?? null,
  });

  const { pipeline, businessCases, benefits, range } = data;
  const maxStageCount = Math.max(1, ...pipeline.stages.map((s) => s.count));
  const maxMonthValue = Math.max(
    1,
    ...benefits.months.map((m) => Math.max(m.planned, m.realized ?? 0)),
  );
  const hasAnyData = pipeline.total > 0 || businessCases.total > 0 || benefits.recordsTotal > 0;

  return (
    <div className="trilheo-page mx-auto max-w-5xl space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="trilheo-heading text-3xl font-bold tracking-tight">Painel de inovação</h1>
          <p className="text-sm text-muted-foreground">
            Funil de ideias, situação dos business cases e benefícios previstos x realizados.
          </p>
        </div>
        <Link
          href={`/${params.orgSlug}/innovation`}
          className="text-sm text-primary hover:underline"
        >
          ← Voltar para Inovação
        </Link>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4 shadow-sm">
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Board</span>
          <select
            name="board"
            defaultValue={data.boardId ?? ""}
            className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-base sm:text-sm shadow-sm"
          >
            <option value="">Todos os boards</option>
            {data.boards.map((board) => (
              <option key={board.id} value={board.id}>
                {board.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">De</span>
          <input
            type="month"
            name="de"
            defaultValue={range.from}
            className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-base sm:text-sm shadow-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Até</span>
          <input
            type="month"
            name="ate"
            defaultValue={range.to}
            className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-base sm:text-sm shadow-sm"
          />
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors duration-fast hover:bg-primary/90"
        >
          Aplicar
        </button>
      </form>

      {!hasAnyData && (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Ainda não há ideias, business cases ou benefícios para mostrar. Comece registrando uma
          ideia em um board de inovação.
        </div>
      )}

      {/* Indicadores principais */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Ideias abertas" value={String(pipeline.open)} hint={`${pipeline.total} no total`} />
        <Kpi
          label="Tempo médio parado"
          value={formatDays(pipeline.avgDaysParkedOpen)}
          hint="Nas etapas abertas, desde a última atualização"
        />
        <Kpi
          label="Em aprovação"
          value={String(businessCases.inApproval)}
          hint={`${businessCases.approved} aprovado(s)`}
        />
        <Kpi
          label="ROI médio (aprovados)"
          value={formatPercent(businessCases.avgRoiApproved)}
          hint={
            businessCases.approvedWithoutRoi > 0
              ? `${businessCases.approvedWithoutRoi} sem ROI calculável`
              : "No horizonte de cada caso"
          }
        />
      </section>

      {/* Funil */}
      <section className="space-y-3 border-t border-border pt-6">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Funil de ideias</h2>
          <p className="text-xs text-muted-foreground">
            Quantidade de ideias por etapa. O tempo parado usa a data da última atualização da
            ideia, porque o sistema não guarda o histórico de cada movimentação.
          </p>
        </div>
        <ul className="space-y-2">
          {pipeline.stages.map((stage) => (
            <FunnelRow key={stage.stageType} stage={stage} maxCount={maxStageCount} />
          ))}
        </ul>
      </section>

      {/* Business cases */}
      <section className="space-y-3 border-t border-border pt-6">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Business cases</h2>
          <p className="text-xs text-muted-foreground">Situação atual de todos os casos da organização.</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatusTile label="Rascunho" value={businessCases.draft} />
          <StatusTile label="Em aprovação" value={businessCases.inApproval} />
          <StatusTile label="Aprovados" value={businessCases.approved} />
          <StatusTile label="Reprovados" value={businessCases.rejected} />
        </div>
      </section>

      {/* Benefícios */}
      <section className="space-y-4 border-t border-border pt-6">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Benefícios: previsto x realizado</h2>
          <p className="text-xs text-muted-foreground">
            Período de {formatMonthLabel(range.from)} a {formatMonthLabel(range.to)}.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Previsto" value={brl.format(benefits.planned)} />
          <Kpi label="Realizado" value={brl.format(benefits.realized)} />
          <Kpi
            label="Realização"
            value={formatPercent(benefits.realizationPercent)}
            hint="Realizado sobre o previsto dos meses já lançados"
          />
          <Kpi
            label="Lançamentos"
            value={`${benefits.recordsLaunched} de ${benefits.recordsTotal}`}
            hint="Registros com realizado informado"
          />
        </div>

        {benefits.recordsTotal === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum benefício previsto neste período.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="trilheo-table w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Mês</th>
                  <th className="py-2 pr-3 font-medium">Previsto</th>
                  <th className="py-2 pr-3 font-medium">Realizado</th>
                  <th className="py-2 font-medium">Comparativo</th>
                </tr>
              </thead>
              <tbody>
                {benefits.months.map((row) => (
                  <tr key={row.month} className="border-t">
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {formatMonthLabel(row.month)}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{brl.format(row.planned)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">
                      {row.realized === null ? (
                        <span className="text-muted-foreground">não lançado</span>
                      ) : (
                        brl.format(row.realized)
                      )}
                    </td>
                    <td className="w-1/3 py-2">
                      <div className="space-y-2">
                        <div
                          className="h-2 rounded bg-primary/25"
                          style={{ width: `${(row.planned / maxMonthValue) * 100}%` }}
                          aria-label="Previsto"
                        />
                        {row.realized !== null && (
                          <div
                            className="h-2 rounded bg-success"
                            style={{ width: `${(row.realized / maxMonthValue) * 100}%` }}
                            aria-label="Realizado"
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 trilheo-heading text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function StatusTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="trilheo-heading text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function FunnelRow({ stage, maxCount }: { stage: PipelineStageSummary; maxCount: number }) {
  const width = (stage.count / maxCount) * 100;
  return (
    <li className="grid grid-cols-1 items-center gap-2 text-sm sm:grid-cols-[9rem_1fr_auto] sm:gap-3">
      <span className="truncate">{stage.label}</span>
      <div className="h-3 overflow-hidden rounded bg-muted">
        <div
          className="h-full rounded"
          style={{ width: `${width}%`, backgroundColor: stage.color }}
        />
      </div>
      <span className="whitespace-nowrap text-right tabular-nums">
        <span className="font-medium">{stage.count}</span>
        {stage.avgDaysParked !== null && (
          <span className="ml-2 text-xs text-muted-foreground">
            parada há {formatDays(stage.avgDaysParked)} em média
          </span>
        )}
      </span>
    </li>
  );
}
