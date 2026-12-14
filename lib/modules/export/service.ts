import { listIdeasByStage } from "@/lib/modules/innovation/service";
import {
  computeNetBenefit,
  computePaybackMonths,
  computeRoiPercent,
  computeTotalBenefit,
  computeTotalCost,
} from "@/lib/modules/business-case/constants";
import {
  listAllBenefitRecordsForOrganization,
  listBusinessCasesForOrganization,
} from "@/lib/modules/business-case/service";
import { listAllTasksForExport } from "@/lib/modules/task/service";
import { TASK_STATUS_LABELS, type TaskStatus } from "@/lib/modules/task";
import { formatDateBr, toCsv, type CsvCell, type CsvSeparator } from "./csv";

export const EXPORT_KINDS = ["tasks", "ideas", "business-cases", "benefits"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export class ExportError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_KIND" | "MISSING_ID",
  ) {
    super(message);
    this.name = "ExportError";
  }
}

export function parseExportKind(value: string | null): ExportKind | null {
  return EXPORT_KINDS.find((k) => k === value) ?? null;
}

/** Período do benefício é sempre dia 1 em UTC: mês/ano sem risco de cair no mês anterior. */
function formatPeriod(period: Date): string {
  const mm = String(period.getUTCMonth() + 1).padStart(2, "0");
  return `${mm}/${period.getUTCFullYear()}`;
}

function today(): string {
  return formatDateBr(new Date()).split("/").reverse().join("-");
}

type Built = { header: string[]; rows: CsvCell[][] };

async function tasksRows(organizationId: string, workflowId: string): Promise<Built> {
  const tasks = await listAllTasksForExport(organizationId, workflowId);
  const titleById = new Map(tasks.map((t) => [t.id, t.title]));
  return {
    header: ["Título", "Tarefa pai", "Status", "Prioridade", "Responsável", "Início", "Prazo", "Marco"],
    rows: tasks.map((t) => [
      t.title,
      t.parentTaskId ? (titleById.get(t.parentTaskId) ?? "") : "",
      TASK_STATUS_LABELS[t.status as TaskStatus] ?? t.status,
      t.priority ?? "",
      t.assignee?.name ?? t.assignee?.email ?? "",
      t.startDate,
      t.dueDate,
      t.isMilestone,
    ]),
  };
}

async function ideasRows(organizationId: string, boardId: string): Promise<Built> {
  const { columns } = await listIdeasByStage(organizationId, boardId);
  const rows: CsvCell[][] = [];
  for (const column of columns) {
    for (const idea of column.ideas) {
      rows.push([
        column.stage.name,
        idea.title,
        idea.description ?? "",
        idea.source,
        idea.author?.name ?? idea.author?.email ?? idea.submitterName ?? "",
        idea.gutGravity,
        idea.gutUrgency,
        idea.gutTrend,
        idea.gutScore,
        idea.createdAt,
      ]);
    }
  }
  return {
    header: ["Etapa", "Título", "Descrição", "Origem", "Autor", "Gravidade", "Urgência", "Tendência", "Pontuação GUT", "Criada em"],
    rows,
  };
}

async function businessCasesRows(organizationId: string): Promise<Built> {
  const cases = await listBusinessCasesForOrganization(organizationId);
  return {
    header: [
      "Ideia",
      "Business case",
      "Status",
      "Horizonte (meses)",
      "CAPEX",
      "OPEX mensal",
      "Benefício mensal",
      "Custo total",
      "Benefício total",
      "Resultado líquido",
      "ROI (%)",
      "Payback (meses)",
      "Criado em",
    ],
    rows: cases.map((bc) => {
      const totalCost = computeTotalCost(bc.capex, bc.opexMonthly, bc.horizonMonths);
      const totalBenefit = computeTotalBenefit(bc.benefitMonthly, bc.horizonMonths);
      const net = computeNetBenefit(totalBenefit, totalCost);
      const roi = computeRoiPercent(net, totalCost);
      const payback = computePaybackMonths(bc.capex, bc.benefitMonthly, bc.opexMonthly);
      return [
        bc.idea.title,
        bc.title,
        bc.status,
        bc.horizonMonths,
        bc.capex,
        bc.opexMonthly,
        bc.benefitMonthly,
        totalCost,
        totalBenefit,
        net,
        roi === null ? "" : Math.round(roi * 10) / 10,
        payback === null ? "" : Math.round(payback * 10) / 10,
        bc.createdAt,
      ];
    }),
  };
}

async function benefitsRows(organizationId: string): Promise<Built> {
  const records = await listAllBenefitRecordsForOrganization(organizationId);
  return {
    header: ["Business case", "Período", "Previsto", "Realizado", "Diferença", "Observações"],
    rows: records.map((r) => [
      r.businessCase.title,
      formatPeriod(r.period),
      r.plannedAmount,
      r.actualAmount,
      r.actualAmount === null ? "" : Math.round((r.actualAmount - r.plannedAmount) * 100) / 100,
      r.notes ?? "",
    ]),
  };
}

/**
 * Gera o CSV de um tipo de dado. A visibilidade segue a das telas: as listas
 * e os cards são da organização; a exportação não mostra nada além disso.
 */
export async function exportCsv(
  organizationId: string,
  kind: ExportKind,
  options: { sep: CsvSeparator; id?: string },
): Promise<{ filename: string; body: string }> {
  let built: Built;
  let name: string;
  if (kind === "tasks") {
    if (!options.id) throw new ExportError("Informe a lista (id).", "MISSING_ID");
    built = await tasksRows(organizationId, options.id);
    name = "tarefas";
  } else if (kind === "ideas") {
    if (!options.id) throw new ExportError("Informe o board (id).", "MISSING_ID");
    built = await ideasRows(organizationId, options.id);
    name = "ideias";
  } else if (kind === "business-cases") {
    built = await businessCasesRows(organizationId);
    name = "business-cases";
  } else {
    built = await benefitsRows(organizationId);
    name = "beneficios";
  }
  return {
    filename: `trilheo-${name}-${today()}.csv`,
    body: toCsv(built.header, built.rows, options.sep),
  };
}
