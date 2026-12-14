import { GoogleGenerativeAI } from "@google/generative-ai";
import { getIdeaWithDetails, InnovationError } from "@/lib/modules/innovation/service";
import { listComments } from "@/lib/modules/comment/service";
import { listTools } from "@/lib/modules/tools/service";
import type { FiveWTwoHContent, FiveWhysContent, IshikawaContent } from "@/lib/modules/tools/schemas";
import { listBusinessCasesForIdea } from "@/lib/modules/business-case/service";
import { computeFinancials, BUSINESS_CASE_STATUS_LABELS, type BusinessCaseStatus } from "@/lib/modules/business-case/constants";
import { getTaskWithDetails, TaskError } from "@/lib/modules/task/service";
import { TASK_STATUS_LABELS, TASK_PRIORITY_LABELS, type TaskStatus, type TaskPriority } from "@/lib/modules/task/constants";
import { db } from "@/lib/db";
import { recordActivity } from "@/lib/modules/activity/service";
import { getBusinessCase, listBenefitRecords } from "@/lib/modules/business-case/service";
import { getProjectClosure } from "@/lib/modules/knowledge/service";
import { PROJECT_OUTCOME_LABELS, type ProjectOutcome } from "@/lib/modules/knowledge/constants";
import { COPILOT_SYSTEM_PREAMBLE } from "./constants";
import type { AskCopilotInput } from "./schemas";

export class CopilotError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "NOT_CONFIGURED" | "PROVIDER_ERROR",
  ) {
    super(message);
    this.name = "CopilotError";
  }
}

function money(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ── Construção de contexto (dados reais, nunca resumo genérico) ─────

async function buildIdeaContext(organizationId: string, ideaId: string): Promise<string> {
  let idea;
  try {
    idea = await getIdeaWithDetails(organizationId, ideaId);
  } catch (err) {
    if (err instanceof InnovationError && err.code === "NOT_FOUND") {
      throw new CopilotError("Ideia não encontrada.", "NOT_FOUND");
    }
    throw err;
  }

  const [comments, tools, businessCases] = await Promise.all([
    listComments(organizationId, "Idea", ideaId),
    listTools(organizationId, "Idea", ideaId),
    listBusinessCasesForIdea(organizationId, ideaId),
  ]);

  const lines: string[] = [];
  lines.push("=== IDEIA ===");
  lines.push(`Título: ${idea.title}`);
  lines.push(`Descrição: ${idea.description ?? "(sem descrição)"}`);
  lines.push(`Estágio do pipeline: ${idea.pipelineStage.name}${idea.pipelineStage.isFinal ? " (final)" : ""}`);
  lines.push(`Origem: ${idea.source}`);
  lines.push(`Autor: ${idea.author ? idea.author.name ?? idea.author.email : idea.submitterName ?? "Anônimo (envio público)"}`);
  if (idea.gutScore != null) {
    lines.push(`Matriz GUT: Gravidade ${idea.gutGravity}, Urgência ${idea.gutUrgency}, Tendência ${idea.gutTrend} — Score ${idea.gutScore}/125`);
  } else {
    lines.push("Matriz GUT: ainda não pontuada.");
  }

  lines.push("");
  lines.push("=== FERRAMENTAS DE ANÁLISE (Melhoria Contínua) ===");
  if (tools.length === 0) {
    lines.push("Nenhuma ferramenta de análise registrada.");
  }
  for (const t of tools) {
    if (t.type === "FIVE_WHYS") {
      const c = t.content as FiveWhysContent;
      const rootCause = c.whys[c.whys.length - 1]?.answer;
      lines.push(`- [5 Porquês] "${t.title}" — problema: ${c.problem || "(não informado)"}; causa raiz: ${rootCause || "(não concluída)"}`);
    } else if (t.type === "ISHIKAWA") {
      const c = t.content as IshikawaContent;
      lines.push(`- [Ishikawa] "${t.title}" — problema: ${c.problem || "(não informado)"}`);
      for (const cat of c.categories) {
        if (cat.causes.length > 0) lines.push(`    ${cat.name}: ${cat.causes.filter(Boolean).join("; ")}`);
      }
    } else if (t.type === "FIVE_W_TWO_H") {
      const c = t.content as FiveWTwoHContent;
      lines.push(`- [5W2H] "${t.title}" — ${c.actions.length} ação(ões): ${c.actions.map((a) => a.what).filter(Boolean).join("; ")}`);
    }
  }

  lines.push("");
  lines.push("=== BUSINESS CASE ===");
  if (businessCases.length === 0) {
    lines.push("Nenhum Business Case criado para esta ideia ainda.");
  }
  for (const bc of businessCases) {
    const f = computeFinancials(bc.capex, bc.opexMonthly, bc.benefitMonthly, bc.horizonMonths);
    lines.push(
      `- "${bc.title}" — status: ${BUSINESS_CASE_STATUS_LABELS[bc.status as BusinessCaseStatus] ?? bc.status}; ` +
        `CAPEX ${money(bc.capex)}; OPEX/mês ${money(bc.opexMonthly)}; benefício/mês ${money(bc.benefitMonthly)}; ` +
        `horizonte ${bc.horizonMonths} meses; benefício líquido ${money(f.netBenefit)}; ` +
        `ROI ${f.roiPercent == null ? "—" : f.roiPercent.toFixed(1) + "%"}; ` +
        `payback ${f.paybackMonths == null ? "não se paga" : f.paybackMonths.toFixed(1) + " meses"}` +
        (bc.rejectionReason ? `; motivo da reprovação: ${bc.rejectionReason}` : ""),
    );
  }

  lines.push("");
  lines.push("=== COMENTÁRIOS (mais recentes primeiro, até 10) ===");
  if (comments.length === 0) {
    lines.push("Nenhum comentário ainda.");
  }
  for (const c of comments.slice(-10).reverse()) {
    lines.push(`- ${c.author.name ?? c.author.email}: "${c.body.slice(0, 400)}"`);
  }

  return lines.join("\n");
}

async function buildTaskContext(organizationId: string, taskId: string): Promise<string> {
  let task;
  try {
    task = await getTaskWithDetails(organizationId, taskId);
  } catch (err) {
    if (err instanceof TaskError && err.code === "NOT_FOUND") {
      throw new CopilotError("Task não encontrada.", "NOT_FOUND");
    }
    throw err;
  }
  const comments = await listComments(organizationId, "Task", taskId);

  const lines: string[] = [];
  lines.push("=== TASK ===");
  lines.push(`Título: ${task.title}`);
  lines.push(`Descrição: ${task.description ?? "(sem descrição)"}`);
  lines.push(`Status: ${TASK_STATUS_LABELS[task.status as TaskStatus] ?? task.status}`);
  lines.push(`Prioridade: ${task.priority ? TASK_PRIORITY_LABELS[task.priority as TaskPriority] ?? task.priority : "sem prioridade"}`);
  lines.push(`Responsável: ${task.assignee ? task.assignee.name ?? task.assignee.email : "sem responsável"}`);
  lines.push(`Data início: ${task.startDate ? task.startDate.toLocaleDateString("pt-BR") : "não definida"}`);
  lines.push(`Data fim: ${task.dueDate ? task.dueDate.toLocaleDateString("pt-BR") : "não definida"}`);
  lines.push(`Marco: ${task.isMilestone ? "sim" : "não"}`);

  lines.push("");
  lines.push("=== SUBTAREFAS ===");
  if (task.subtasks.length === 0) {
    lines.push("Nenhuma subtarefa.");
  }
  for (const s of task.subtasks) {
    lines.push(`- ${s.title} (${TASK_STATUS_LABELS[s.status as TaskStatus] ?? s.status})`);
  }

  lines.push("");
  lines.push("=== COMENTÁRIOS (mais recentes primeiro, até 10) ===");
  if (comments.length === 0) {
    lines.push("Nenhum comentário ainda.");
  }
  for (const c of comments.slice(-10).reverse()) {
    lines.push(`- ${c.author.name ?? c.author.email}: "${c.body.slice(0, 400)}"`);
  }

  return lines.join("\n");
}

// ── Fase 12: business case, benefício e projeto ─────────────────────

/** Limites para manter o contexto pequeno (custo de API e vazamento). */
export const MAX_CONTEXT_CHARS = 12000;
const MAX_BENEFIT_MONTHS = 36;
const MAX_PROJECT_TASKS = 60;

function clampContext(text: string): string {
  return text.length > MAX_CONTEXT_CHARS
    ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n[contexto truncado por tamanho]`
    : text;
}

/** Traduz NOT_FOUND dos services para CopilotError, sem esconder outros erros. */
function rethrowNotFound(entity: string, err: unknown): never {
  if (err && typeof err === "object" && (err as { code?: string }).code === "NOT_FOUND") {
    throw new CopilotError(`${entity} não encontrado(a).`, "NOT_FOUND");
  }
  throw err;
}

/** Linhas do benefício realizado, mês a mês, com a realização nos meses lançados. */
function benefitSection(
  records: { period: Date; plannedAmount: number; actualAmount: number | null }[],
  plannedMonthly: number,
): string[] {
  const lines = ["=== BENEFÍCIO REALIZADO (mês a mês) ==="];
  if (records.length === 0) lines.push("Nenhum benefício registrado ainda.");
  let plannedLaunched = 0;
  let realized = 0;
  for (const r of records.slice(0, MAX_BENEFIT_MONTHS)) {
    const key = r.period.toISOString().slice(0, 7);
    if (r.actualAmount == null) {
      lines.push(`- ${key}: previsto ${money(r.plannedAmount)}; não lançado`);
    } else {
      plannedLaunched += r.plannedAmount;
      realized += r.actualAmount;
      lines.push(`- ${key}: previsto ${money(r.plannedAmount)}; realizado ${money(r.actualAmount)}`);
    }
  }
  if (records.length > MAX_BENEFIT_MONTHS) {
    lines.push(`(${records.length - MAX_BENEFIT_MONTHS} mês(es) adicionais omitidos)`);
  }
  lines.push(`Benefício mensal planejado: ${money(plannedMonthly)}`);
  lines.push(
    plannedLaunched > 0
      ? `Realização nos meses lançados: ${((realized / plannedLaunched) * 100).toFixed(1)}% (realizado ${money(realized)} de ${money(plannedLaunched)} previstos)`
      : "Realização: ainda não há meses lançados.",
  );
  return lines;
}

async function loadBusinessCase(organizationId: string, bcId: string) {
  try {
    return await getBusinessCase(organizationId, bcId);
  } catch (err) {
    rethrowNotFound("Business case", err);
  }
}

async function buildBusinessCaseContext(organizationId: string, bcId: string): Promise<string> {
  const bc = await loadBusinessCase(organizationId, bcId);
  const [idea, benefits] = await Promise.all([
    db.idea.findFirst({
      where: { id: bc.ideaId, organizationId },
      select: { title: true, board: { select: { name: true } } },
    }),
    listBenefitRecords(organizationId, bcId),
  ]);
  const f = computeFinancials(bc.capex, bc.opexMonthly, bc.benefitMonthly, bc.horizonMonths);
  const lines: string[] = [];
  lines.push("=== BUSINESS CASE ===");
  lines.push(`Título: ${bc.title}`);
  lines.push(`Descrição: ${bc.description ?? "(sem descrição)"}`);
  lines.push(`Ideia de origem: ${idea ? `${idea.title} (board ${idea.board.name})` : "não encontrada"}`);
  lines.push(`Status: ${BUSINESS_CASE_STATUS_LABELS[bc.status as BusinessCaseStatus] ?? bc.status}`);
  lines.push(`CAPEX: ${money(bc.capex)}; OPEX/mês: ${money(bc.opexMonthly)}; benefício/mês: ${money(bc.benefitMonthly)}; horizonte: ${bc.horizonMonths} meses`);
  lines.push(`Custo total no horizonte: ${money(f.totalCost)}; benefício total: ${money(f.totalBenefit)}; benefício líquido: ${money(f.netBenefit)}`);
  lines.push(`ROI: ${f.roiPercent == null ? "—" : f.roiPercent.toFixed(1) + "%"}; payback: ${f.paybackMonths == null ? "não se paga" : f.paybackMonths.toFixed(1) + " meses"}`);
  if (bc.gestorApprovedAt) {
    lines.push(`Aprovado pelo gestor em ${bc.gestorApprovedAt.toLocaleDateString("pt-BR")}${bc.gestorComment ? `: "${bc.gestorComment.slice(0, 300)}"` : ""}`);
  }
  if (bc.adminApprovedAt) {
    lines.push(`Aprovado pelo admin em ${bc.adminApprovedAt.toLocaleDateString("pt-BR")}${bc.adminComment ? `: "${bc.adminComment.slice(0, 300)}"` : ""}`);
  }
  if (bc.rejectedAt) {
    lines.push(`Reprovado em ${bc.rejectedAt.toLocaleDateString("pt-BR")}${bc.rejectionReason ? `: ${bc.rejectionReason.slice(0, 300)}` : ""}`);
  }
  lines.push("");
  lines.push(...benefitSection(benefits, bc.benefitMonthly));
  return lines.join("\n");
}

async function buildBenefitContext(organizationId: string, bcId: string): Promise<string> {
  const bc = await loadBusinessCase(organizationId, bcId);
  const records = await listBenefitRecords(organizationId, bcId);
  return [
    "=== BENEFÍCIO ===",
    `Business case: ${bc.title}`,
    `Status do business case: ${BUSINESS_CASE_STATUS_LABELS[bc.status as BusinessCaseStatus] ?? bc.status}`,
    ...benefitSection(records, bc.benefitMonthly),
  ].join("\n");
}

async function buildProjectContext(organizationId: string, workflowId: string): Promise<string> {
  let closure;
  try {
    closure = await getProjectClosure(organizationId, workflowId);
  } catch (err) {
    rethrowNotFound("Lista", err);
  }
  const tasks = await db.task.findMany({
    where: { organizationId, workflowId, parentTaskId: null },
    orderBy: { order: "asc" },
    take: 500,
    select: {
      title: true,
      status: true,
      dueDate: true,
      assignee: { select: { name: true, email: true } },
    },
  });
  const now = Date.now();
  const overdue = tasks.filter((t) => t.dueDate && t.dueDate.getTime() < now && t.status !== "done").length;
  const byStatus = new Map<string, number>();
  for (const t of tasks) byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);

  const lines: string[] = [];
  lines.push("=== PROJETO ===");
  lines.push(`Lista: ${closure.workflow.name}`);
  lines.push(
    closure.isProject && closure.businessCase
      ? `Business case de origem: ${closure.businessCase.title}`
      : "Este workflow não é um projeto gerado por business case.",
  );
  // Progresso calculado sobre as tarefas carregadas aqui (getProjectClosure só conta para projetos).
  const doneCount = tasks.filter((t) => t.status === "done").length;
  lines.push(`Progresso: ${doneCount} de ${tasks.length} tarefa(s) concluída(s)`);
  lines.push(`Tarefas atrasadas: ${overdue}`);
  lines.push(
    `Por status: ${[...byStatus.entries()].map(([s, n]) => `${TASK_STATUS_LABELS[s as TaskStatus] ?? s} ${n}`).join("; ") || "sem tarefas"}`,
  );
  if (closure.retrospective) {
    const r = closure.retrospective;
    lines.push("");
    lines.push("=== ENCERRAMENTO ===");
    lines.push(`Resultado: ${PROJECT_OUTCOME_LABELS[r.outcome as ProjectOutcome] ?? r.outcome}${r.problemType ? `; tipo de problema: ${r.problemType}` : ""}`);
    lines.push(`O que funcionou: ${r.whatWorked}`);
    lines.push(`O que não funcionou: ${r.whatDidnt}`);
    lines.push(`O que replicar: ${r.replicate}`);
  }
  lines.push("");
  lines.push(`=== TAREFAS (até ${MAX_PROJECT_TASKS}) ===`);
  if (tasks.length === 0) lines.push("Nenhuma tarefa neste workflow.");
  for (const t of tasks.slice(0, MAX_PROJECT_TASKS)) {
    const who = t.assignee ? t.assignee.name ?? t.assignee.email : "sem responsável";
    const due = t.dueDate ? t.dueDate.toLocaleDateString("pt-BR") : "sem prazo";
    lines.push(`- ${t.title} — ${TASK_STATUS_LABELS[t.status as TaskStatus] ?? t.status}; ${who}; prazo ${due}`);
  }
  if (tasks.length > MAX_PROJECT_TASKS) lines.push(`(${tasks.length - MAX_PROJECT_TASKS} tarefa(s) omitida(s))`);
  return lines.join("\n");
}

/** Monta o contexto de um objeto da organização. Tipo ou id de outra organização não existem aqui. */
export async function buildCopilotContext(organizationId: string, contextType: string, contextId: string): Promise<string> {
  let text: string;
  if (contextType === "Idea") text = await buildIdeaContext(organizationId, contextId);
  else if (contextType === "Task") text = await buildTaskContext(organizationId, contextId);
  else if (contextType === "BusinessCase") text = await buildBusinessCaseContext(organizationId, contextId);
  else if (contextType === "Benefit") text = await buildBenefitContext(organizationId, contextId);
  else if (contextType === "Project") text = await buildProjectContext(organizationId, contextId);
  else throw new CopilotError("Tipo de contexto inválido.", "NOT_FOUND");
  return clampContext(text);
}

// ── Chamada ao Gemini ────────────────────────────────────────────────

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new CopilotError(
      "Innovation Copilot não está configurado nesta instalação (GEMINI_API_KEY ausente).",
      "NOT_CONFIGURED",
    );
  }
  return new GoogleGenerativeAI(apiKey);
}

/**
 * Registra o uso no histórico do business case de origem (sem o texto da
 * pergunta nem da resposta: só o tipo de contexto e os tamanhos).
 */
export async function recordCopilotUsage(
  organizationId: string,
  actorId: string | null,
  input: { contextType: string; contextId: string; question: string },
  contextChars: number,
): Promise<void> {
  let bcId: string | null = null;
  if (input.contextType === "BusinessCase" || input.contextType === "Benefit") {
    bcId = input.contextId;
  } else if (input.contextType === "Project") {
    const bc = await db.businessCase.findFirst({
      where: { organizationId, generatedWorkflowId: input.contextId },
      select: { id: true },
    });
    bcId = bc?.id ?? null;
  }
  if (!bcId) return;
  await db.$transaction((tx) =>
    recordActivity(tx, {
      organizationId,
      entityType: "BUSINESS_CASE",
      entityId: bcId!,
      actorId,
      action: "COPILOT_QUERY",
      payload: {
        contextType: input.contextType,
        contextChars,
        questionChars: input.question.length,
      },
    }),
  );
}

export async function askCopilot(organizationId: string, input: AskCopilotInput, actorId?: string | null): Promise<string> {
  const contextText = await buildCopilotContext(organizationId, input.contextType, input.contextId);
  const genAI = getClient();
  const modelName = process.env.GEMINI_MODEL || "gemini-3.6-flash";
  const model = genAI.getGenerativeModel({
    model: modelName,
    systemInstruction: `${COPILOT_SYSTEM_PREAMBLE}\n\n${contextText}`,
  });

  try {
    const chat = model.startChat({
      history: (input.history ?? []).map((h) => ({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: h.text }],
      })),
    });
    const result = await chat.sendMessage(input.question);
    const text = result.response.text();
    if (!text.trim()) {
      throw new CopilotError("O Gemini não devolveu uma resposta.", "PROVIDER_ERROR");
    }
    try {
      await recordCopilotUsage(organizationId, actorId ?? null, input, contextText.length);
    } catch (err) {
      // Falha no registro não derruba a resposta, mas não pode passar em silêncio.
      console.error("copilot: falha ao registrar uso", err);
    }
    return text;
  } catch (err) {
    if (err instanceof CopilotError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new CopilotError(`Erro ao consultar o Gemini: ${message}`, "PROVIDER_ERROR");
  }
}
