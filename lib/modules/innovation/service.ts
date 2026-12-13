import { db } from "@/lib/db";
import { recordActivity } from "../activity/service";
import type { PhaseDeleteSummary } from "@/lib/modules/phase/delete-confirmation";
import { enqueueWebhookEvent } from "@/lib/modules/webhook/service";
import { computeOrderUpdates, isCompleteOrderSet } from "@/lib/modules/workspace/reorder";
import {
  listBenefitRecordsForPainel,
  listBusinessCasesForPainel,
} from "@/lib/modules/business-case/service";
import {
  buildDefaultPipelineStages,
  computeGutScore,
  DEFAULT_IDEA_SOURCE,
  isFinalStageType,
  isValidIdeaSource,
  isValidStageType,
  STAGE_TYPE_COLORS,
} from "./constants";
import {
  monthRangeBounds,
  resolveMonthRange,
  summarizeBenefits,
  summarizeBusinessCases,
  summarizePipeline,
} from "./painel";
import type {
  CreateIdeaBoardInput,
  CreateIdeaInput,
  CreateIdeaPipelineInput,
  CreateIdeaPipelineStageInput,
  MoveIdeaInput,
  ReorderIdeaPipelineStagesInput,
  SetIdeaGutInput,
  SubmitPublicIdeaInput,
  UpdateIdeaBoardInput,
  UpdateIdeaInput,
  UpdateIdeaPipelineInput,
  UpdateIdeaPipelineStageInput,
} from "./schemas";

export class InnovationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "NOT_FOUND"
      | "CROSS_ORG"
      | "PIPELINE_IN_USE"
      | "STAGE_HAS_IDEAS"
      | "PIPELINE_HAS_NO_STAGES"
      | "INVALID_STAGE_TYPE"
      | "INVALID_SOURCE"
      | "APPROVE_REQUIRED"
      | "EXIT_FINAL_REQUIRES_APPROVE"
      | "CROSS_PIPELINE"
      | "INVALID_ORDER_SET"
      | "PUBLIC_CAPTURE_DISABLED"
      | "LAST_STAGE",
  ) {
    super(message);
    this.name = "InnovationError";
  }
}

/**
 * Mesma regra dos módulos workspace/task (ver workspace/service.ts):
 * toda função recebe `organizationId` (da sessão, nunca do client) e
 * filtra por ele em toda query. Quando um recurso não é encontrado
 * com esse filtro, tratamos como "não existe" mesmo que exista em
 * outra organização — nunca vazamos a diferença (evita enumeração
 * cross-tenant).
 */
function notFound(entity: string): never {
  throw new InnovationError(`${entity} não encontrado(a).`, "NOT_FOUND");
}

/** Slug amigável para URL (/[orgSlug]/innovation/[boardSlug]). */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

async function assertPipelineInOrg(organizationId: string, pipelineId: string) {
  const pipeline = await db.ideaPipeline.findFirst({
    where: { id: pipelineId, organizationId },
    select: { id: true },
  });
  if (!pipeline) notFound("Pipeline");
}

async function assertSpaceInOrg(organizationId: string, spaceId: string) {
  const space = await db.space.findFirst({
    where: { id: spaceId, organizationId },
    select: { id: true },
  });
  if (!space) notFound("Space");
}

async function assertBoardInOrg(organizationId: string, boardId: string) {
  const board = await db.ideaBoard.findFirst({
    where: { id: boardId, organizationId },
    select: { id: true, pipelineId: true },
  });
  if (!board) notFound("Board");
  return board;
}

// ── Pipeline ────────────────────────────────────────────────────────

/** Fase no formato das telas: `semantic` também aparece como `stageType`. */
function asStage<T extends { semantic: string; _count: { ideas: number } }>(phase: T) {
  const { _count, ...rest } = phase;
  return { ...rest, stageType: rest.semantic, itemCount: _count.ideas };
}

/**
 * Anexa as fases (PipelinePhase, mesmo id do IdeaPipeline) a cada pipeline de
 * ideias. Uma consulta só para o conjunto inteiro.
 */
async function withStages<T extends { id: string }>(pipelines: T[]) {
  const ids = pipelines.map((p) => p.id);
  const phases =
    ids.length === 0
      ? []
      : await db.pipelinePhase.findMany({
          where: { pipelineId: { in: ids } },
          orderBy: { order: "asc" },
          include: { _count: { select: { ideas: true } } },
        });
  return pipelines.map((p) => ({
    ...p,
    stages: phases.filter((f) => f.pipelineId === p.id).map(asStage),
  }));
}

export async function listPipelines(organizationId: string) {
  const rows = await db.ideaPipeline.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { boards: true } } },
  });
  return withStages(rows);
}

export async function getPipeline(organizationId: string, id: string) {
  const pipeline = await db.ideaPipeline.findFirst({ where: { id, organizationId } });
  if (!pipeline) notFound("Pipeline");
  const [withPhases] = await withStages([pipeline]);
  return withPhases;
}

/**
 * Cria um pipeline já com o conjunto padrão de estágios
 * (buildDefaultPipelineStages) numa transação — assim o pipeline é
 * imediatamente usável por um board. Reaproveitar estágios de outro
 * pipeline fica para uma futura UI de "duplicar pipeline".
 */
export async function createPipeline(
  organizationId: string,
  input: CreateIdeaPipelineInput,
) {
  const defaults = buildDefaultPipelineStages();
  return db.$transaction(async (tx) => {
    const pipeline = await tx.ideaPipeline.create({
      data: { organizationId, name: input.name },
    });
    // Mesmo id no pipeline unificado (kind IDEA): as fases ficam nele.
    await tx.pipeline.create({
      data: { id: pipeline.id, organizationId, kind: "IDEA", name: input.name },
    });
    await tx.pipelinePhase.createMany({
      data: defaults.map((s, index) => ({
        organizationId,
        pipelineId: pipeline.id,
        name: s.name,
        semantic: s.stageType,
        isFinal: s.isFinal,
        color: STAGE_TYPE_COLORS[s.stageType],
        order: index,
      })),
    });
    return pipeline;
  });
}

export async function updatePipeline(
  organizationId: string,
  id: string,
  input: UpdateIdeaPipelineInput,
) {
  const { count } = await db.ideaPipeline.updateMany({
    where: { id, organizationId },
    data: { name: input.name },
  });
  if (count === 0) notFound("Pipeline");
  return db.ideaPipeline.findUniqueOrThrow({ where: { id } });
}

/**
 * Excluir pipeline: o schema tem `onDelete: Restrict` na relation
 * com boards, então o Postgres recusa se houver boards usando-o.
 * Antecipamos com uma checagem amigável (PIPELINE_IN_USE) para não
 * depender só do erro de FK do banco.
 */
export async function deletePipeline(organizationId: string, id: string) {
  await assertPipelineInOrg(organizationId, id);
  const inUse = await db.ideaBoard.findFirst({
    where: { pipelineId: id, organizationId },
    select: { id: true },
  });
  if (inUse) {
    throw new InnovationError(
      "Pipeline em uso por boards — remova ou troque o pipeline dos boards antes.",
      "PIPELINE_IN_USE",
    );
  }
  const { count } = await db.ideaPipeline.deleteMany({
    where: { id, organizationId },
  });
  if (count === 0) notFound("Pipeline");
}

// ── Stage ────────────────────────────────────────────────────────────

export function listStages(organizationId: string, pipelineId: string) {
  return db.pipelinePhase.findMany({
    where: { organizationId, pipelineId },
    orderBy: { order: "asc" },
  });
}

export async function createStage(
  organizationId: string,
  input: CreateIdeaPipelineStageInput,
) {
  await assertPipelineInOrg(organizationId, input.pipelineId);
  if (!isValidStageType(input.stageType)) {
    throw new InnovationError("Tipo de estágio inválido.", "INVALID_STAGE_TYPE");
  }
  const last = await db.pipelinePhase.findFirst({
    where: { pipelineId: input.pipelineId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  return db.pipelinePhase.create({
    data: {
      organizationId,
      pipelineId: input.pipelineId,
      name: input.name,
      semantic: input.stageType,
      color: input.color ?? STAGE_TYPE_COLORS[input.stageType],
      isFinal: input.isFinal ?? isFinalStageType(input.stageType),
      order: (last?.order ?? -1) + 1,
    },
  });
}

export async function updateStage(
  organizationId: string,
  id: string,
  input: UpdateIdeaPipelineStageInput,
) {
  const existing = await db.pipelinePhase.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!existing) notFound("Estágio");

  if (input.stageType !== undefined && !isValidStageType(input.stageType)) {
    throw new InnovationError("Tipo de estágio inválido.", "INVALID_STAGE_TYPE");
  }

  const { count } = await db.pipelinePhase.updateMany({
    where: { id, organizationId },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.stageType !== undefined && { semantic: input.stageType }),
      ...(input.color !== undefined && { color: input.color }),
      ...(input.isFinal !== undefined && { isFinal: input.isFinal }),
    },
  });
  if (count === 0) notFound("Estágio");
  return db.pipelinePhase.findUniqueOrThrow({ where: { id } });
}

/**
 * Resumo da exclusão de uma fase. Ideias na fase não bloqueiam: são movidas para
 * a fase escolhida (regra da fase unificada). Só a última fase do pipeline bloqueia.
 */
export async function getStageDeleteSummary(
  organizationId: string,
  id: string,
): Promise<PhaseDeleteSummary> {
  const stage = await db.pipelinePhase.findFirst({
    where: { id, organizationId },
    select: { name: true, pipelineId: true },
  });
  if (!stage) notFound("Estágio");
  const [ideas, total] = await Promise.all([
    db.idea.count({ where: { pipelineStageId: id, organizationId } }),
    db.pipelinePhase.count({ where: { pipelineId: stage.pipelineId, organizationId } }),
  ]);
  return {
    phaseName: stage.name,
    blockedReason: total <= 1 ? "A última fase do pipeline não pode ser excluída." : null,
    itemCount: ideas,
    itemLabel: "ideias",
    consequences:
      ideas > 0 ? [`As ${ideas} ideia(s) desta fase serão movidas para a fase escolhida.`] : ["Nenhuma ideia está nesta fase."],
  };
}

/**
 * Excluir fase. Com ideias, `moveToId` é obrigatório e precisa ser outra fase do
 * mesmo pipeline; as ideias são movidas antes da exclusão, na mesma transação.
 */
export async function deleteStage(organizationId: string, id: string, moveToId?: string | null) {
  const stage = await db.pipelinePhase.findFirst({
    where: { id, organizationId },
    select: { id: true, pipelineId: true },
  });
  if (!stage) notFound("Estágio");
  const summary = await getStageDeleteSummary(organizationId, id);
  if (summary.blockedReason) throw new InnovationError(summary.blockedReason, "LAST_STAGE");

  await db.$transaction(async (tx) => {
    if (summary.itemCount > 0) {
      if (!moveToId) {
        throw new InnovationError("Escolha a fase para onde as ideias serão movidas.", "STAGE_HAS_IDEAS");
      }
      if (moveToId === id) {
        throw new InnovationError("A fase de destino precisa ser outra fase.", "STAGE_HAS_IDEAS");
      }
      const target = await tx.pipelinePhase.findFirst({
        where: { id: moveToId, organizationId, pipelineId: stage.pipelineId },
        select: { id: true },
      });
      if (!target) notFound("Estágio de destino");
      await tx.idea.updateMany({
        where: { organizationId, pipelineStageId: id },
        data: { pipelineStageId: moveToId },
      });
    }
    await tx.pipelinePhase.delete({ where: { id } });
  });
}

export async function reorderStages(
  organizationId: string,
  input: ReorderIdeaPipelineStagesInput,
) {
  await assertPipelineInOrg(organizationId, input.pipelineId);
  const current = await db.pipelinePhase.findMany({
    where: { organizationId, pipelineId: input.pipelineId },
    select: { id: true },
  });
  if (!isCompleteOrderSet(current.map((s) => s.id), input.orderedIds)) {
    throw new InnovationError(
      "A lista enviada para reordenar precisa conter exatamente os estágios atuais, sem faltar nem repetir.",
      "INVALID_ORDER_SET",
    );
  }
  const updates = computeOrderUpdates(input.orderedIds);
  await db.$transaction(
    updates.map(({ id, order }) =>
      db.pipelinePhase.updateMany({
        where: { id, organizationId, pipelineId: input.pipelineId },
        data: { order },
      }),
    ),
  );
}

// ── Board ────────────────────────────────────────────────────────────

export function listBoards(organizationId: string) {
  return db.ideaBoard.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    include: {
      pipeline: { select: { id: true, name: true } },
      space: { select: { id: true, name: true } },
      _count: { select: { ideas: true } },
    },
  });
}

export async function getBoardWithStages(organizationId: string, boardId: string) {
  const board = await db.ideaBoard.findFirst({
    where: { id: boardId, organizationId },
    include: {
      pipeline: true,
      space: { select: { id: true, name: true } },
    },
  });
  if (!board) notFound("Board");
  const [pipeline] = await withStages([board.pipeline]);
  return { ...board, pipeline };
}

export async function createBoard(
  organizationId: string,
  input: CreateIdeaBoardInput,
) {
  await assertPipelineInOrg(organizationId, input.pipelineId);
  if (input.spaceId) {
    await assertSpaceInOrg(organizationId, input.spaceId);
  }
  const slug = input.slug || slugify(input.name);
  if (!slug) {
    throw new InnovationError("Não foi possível gerar um slug válido.", "NOT_FOUND");
  }
  return db.ideaBoard.create({
    data: {
      organizationId,
      name: input.name,
      slug,
      description: input.description ?? null,
      spaceId: input.spaceId ?? null,
      pipelineId: input.pipelineId,
    },
  });
}

export async function updateBoard(
  organizationId: string,
  id: string,
  input: UpdateIdeaBoardInput,
) {
  const { count } = await db.ideaBoard.updateMany({
    where: { id, organizationId },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description }),
    },
  });
  if (count === 0) notFound("Board");
  return db.ideaBoard.findUniqueOrThrow({ where: { id } });
}

export async function deleteBoard(organizationId: string, id: string) {
  const { count } = await db.ideaBoard.deleteMany({
    where: { id, organizationId },
  });
  if (count === 0) notFound("Board");
}

// ── Idea ─────────────────────────────────────────────────────────────

/**
 * Ideias de um board agrupadas por estágio — usado pelo Kanban de
 * ideias. Sempre devolve uma coluna por estágio do pipeline do
 * board (mesmo vazia), na ordem de `order`, para a UI montar as
 * colunas sem precisar saber quais estágios existem.
 */
export async function listIdeasByStage(organizationId: string, boardId: string) {
  const board = await getBoardWithStages(organizationId, boardId);
  const ideas = await db.idea.findMany({
    where: { organizationId, boardId },
    orderBy: { createdAt: "asc" },
    include: {
      author: { select: { id: true, name: true, email: true } },
    },
  });
  const byStage: Record<string, typeof ideas> = {};
  for (const stage of board.pipeline.stages) {
    byStage[stage.id] = [];
  }
  for (const idea of ideas) {
    if (!byStage[idea.pipelineStageId]) byStage[idea.pipelineStageId] = [];
    byStage[idea.pipelineStageId].push(idea);
  }
  return {
    board,
    columns: board.pipeline.stages.map((stage) => ({
      stage,
      ideas: byStage[stage.id] ?? [],
    })),
  };
}

/** Primeiro estágio do pipeline (menor `order`) — estágio inicial de captura. */
async function firstStageOfPipeline(pipelineId: string) {
  return db.pipelinePhase.findFirst({
    where: { pipelineId },
    orderBy: { order: "asc" },
    select: { id: true },
  });
}

export async function createIdea(
  organizationId: string,
  authorId: string,
  input: CreateIdeaInput,
) {
  const board = await assertBoardInOrg(organizationId, input.boardId);

  let stageId = input.pipelineStageId;
  if (!stageId) {
    const first = await firstStageOfPipeline(board.pipelineId);
    if (!first) {
      throw new InnovationError(
        "O pipeline do board não tem estágios.",
        "PIPELINE_HAS_NO_STAGES",
      );
    }
    stageId = first.id;
  } else {
    // estágio informado precisa pertencer ao pipeline do board.
    const stage = await db.pipelinePhase.findFirst({
      where: { id: stageId, organizationId, pipelineId: board.pipelineId },
      select: { id: true },
    });
    if (!stage) notFound("Estágio");
  }

  const source = input.source ?? DEFAULT_IDEA_SOURCE;
  if (!isValidIdeaSource(source)) {
    throw new InnovationError("Origem da ideia inválida.", "INVALID_SOURCE");
  }

  return db.$transaction(async (tx) => {
    const idea = await tx.idea.create({
      data: {
        organizationId,
        boardId: input.boardId,
        pipelineStageId: stageId,
        title: input.title,
        description: input.description ?? null,
        authorId,
        source,
      },
      include: {
        author: { select: { id: true, name: true, email: true } },
      },
    });
    await recordActivity(tx, {
      organizationId,
      entityType: "IDEA",
      entityId: idea.id,
      actorId: authorId,
      action: "CREATED",
      payload: { title: idea.title, source },
    });
    return idea;
  });
}

export async function updateIdea(
  organizationId: string,
  id: string,
  input: UpdateIdeaInput,
  actorId?: string | null,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.idea.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });
    if (!existing) notFound("Ideia");

    const changed = [
      ...(input.title !== undefined ? ["title"] : []),
      ...(input.description !== undefined ? ["description"] : []),
    ];
    const { count } = await tx.idea.updateMany({
      where: { id, organizationId },
      data: {
        ...(input.title !== undefined && { title: input.title }),
        ...(input.description !== undefined && { description: input.description }),
      },
    });
    if (count === 0) notFound("Ideia");

    await recordActivity(tx, {
      organizationId,
      entityType: "IDEA",
      entityId: id,
      actorId: actorId ?? null,
      action: "UPDATED",
      payload: { fields: changed.join(",") },
    });

    return tx.idea.findUniqueOrThrow({
      where: { id },
      include: { author: { select: { id: true, name: true, email: true } } },
    });
  });
}

/**
 * Move uma ideia entre estágios do pipeline do board.
 *
 * Regra de estágio final (ver marco-1-idea-pipeline.md): não se sai
 * de um estágio final sem aprovação explícita, e mover PARA um
 * estágio final é uma aprovação/reprovação. Ambos exigem
 * `approve=true` (que no action exige idea:approve, LIDER+).
 *
 * `approve=false` cobre a movimentação comum entre estágios
 * não-finais (idea:move, MEMBRO+).
 */
export async function moveIdea(
  organizationId: string,
  id: string,
  input: MoveIdeaInput,
  actorId?: string | null,
) {
  const idea = await db.idea.findFirst({
    where: { id, organizationId },
    include: {
      board: { select: { pipelineId: true } },
      pipelineStage: { select: { id: true, isFinal: true, name: true, semantic: true } },
    },
  });
  if (!idea) notFound("Ideia");

  const target = await db.pipelinePhase.findFirst({
    where: {
      id: input.targetStageId,
      organizationId,
      pipelineId: idea.board.pipelineId,
    },
    select: { id: true, isFinal: true, name: true, semantic: true },
  });
  if (!target) notFound("Estágio de destino");

  const approve = !!input.approve;

  // Mover PARA estágio final = aprovação/reprovação.
  if (target.isFinal && !approve) {
    throw new InnovationError(
      "Mover para um estágio final exige permissão de aprovação (Líder+).",
      "APPROVE_REQUIRED",
    );
  }
  // Sair DE estágio final (reabrir) = também exige aprovação.
  if (
    idea.pipelineStage.isFinal &&
    idea.pipelineStage.id !== target.id &&
    !approve
  ) {
    throw new InnovationError(
      "Reabrir uma ideia de um estágio final exige permissão de aprovação (Líder+).",
      "EXIT_FINAL_REQUIRES_APPROVE",
    );
  }

  return db.$transaction(async (tx) => {
    const { count } = await tx.idea.updateMany({
      where: { id, organizationId },
      data: { pipelineStageId: target.id },
    });
    if (count === 0) notFound("Ideia");

    // Mover para o mesmo estágio não é uma mudança: não gera evento.
    if (idea.pipelineStage.id !== target.id) {
      await recordActivity(tx, {
        organizationId,
        entityType: "IDEA",
        entityId: id,
        actorId: actorId ?? null,
        action: "STAGE_CHANGED",
        payload: {
          from: idea.pipelineStage.name,
          to: target.name,
          stageType: target.semantic,
        },
      });
      await enqueueWebhookEvent(tx, organizationId, "idea.stage_changed", {
        ideaId: id,
        fromStageId: idea.pipelineStage.id,
        toStageId: target.id,
        toStageName: target.name,
      });
    }

    return tx.idea.findUniqueOrThrow({
      where: { id },
      include: { author: { select: { id: true, name: true, email: true } } },
    });
  });
}

export async function deleteIdea(organizationId: string, id: string) {
  const { count } = await db.idea.deleteMany({
    where: { id, organizationId },
  });
  if (count === 0) notFound("Ideia");
}

/** Ideia com autor, estágio e board (comentários/anexos vêm pelo módulo polimórfico). */
export async function getIdeaWithDetails(organizationId: string, id: string) {
  const idea = await db.idea.findFirst({
    where: { id, organizationId },
    include: {
      author: { select: { id: true, name: true, email: true } },
      pipelineStage: true,
      board: { select: { id: true, name: true, slug: true } },
    },
  });
  if (!idea) notFound("Ideia");
  return idea;
}

// ── Matriz GUT ───────────────────────────────────────────────────────

/**
 * Define a pontuação GUT (Gravidade/Urgência/Tendência) de uma ideia
 * e denormaliza `gutScore` (gravity*urgency*trend) para ordenar o
 * backlog por prioridade sem calcular em memória a cada leitura.
 */
export async function setIdeaGut(organizationId: string, input: SetIdeaGutInput) {
  const gutScore = computeGutScore(input.gravity, input.urgency, input.trend);
  const { count } = await db.idea.updateMany({
    where: { id: input.ideaId, organizationId },
    data: {
      gutGravity: input.gravity,
      gutUrgency: input.urgency,
      gutTrend: input.trend,
      gutScore,
    },
  });
  if (count === 0) notFound("Ideia");
  return db.idea.findUniqueOrThrow({
    where: { id: input.ideaId },
    include: { author: { select: { id: true, name: true, email: true } } },
  });
}

/** Ideias de um board ordenadas por score GUT (maior prioridade primeiro). Ideias sem GUT ficam por último. */
export async function listIdeasByGutScore(organizationId: string, boardId: string) {
  await assertBoardInOrg(organizationId, boardId);
  return db.idea.findMany({
    where: { organizationId, boardId },
    orderBy: [{ gutScore: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
    include: {
      author: { select: { id: true, name: true, email: true } },
      pipelineStage: { select: { id: true, name: true, color: true } },
    },
  });
}

// ── Captura pública (QR Code / formulário) ─────────────────────────

/**
 * Board pelo token público — usado pela página pública (sem sessão)
 * e pelo submit. Só devolve o board se a captura estiver habilitada;
 * board desabilitado ou token inexistente são tratados igual (evita
 * confirmar a um visitante que um token "quase certo" existe).
 */
export async function getBoardByPublicToken(publicToken: string) {
  const board = await db.ideaBoard.findFirst({
    where: { publicToken, publicCaptureEnabled: true },
    include: { pipeline: true },
  });
  if (!board) notFound("Formulário");
  const [pipeline] = await withStages([board.pipeline]);
  return { ...board, pipeline };
}

/**
 * Envio público de ideia (QR Code / formulário) — SEM sessão, então
 * sem `organizationId` de contexto e sem `requirePermission`: a
 * própria existência do board com `publicCaptureEnabled=true` é a
 * autorização (qualquer um com o link pode enviar, de propósito).
 * `authorId` fica nulo; `submitterName`/`submitterEmail` guardam a
 * identificação em texto livre (decisão registrada no CONTEXTO.MD).
 */
export async function submitPublicIdea(input: SubmitPublicIdeaInput) {
  const board = await getBoardByPublicToken(input.publicToken);
  const first = board.pipeline.stages[0];
  if (!first) {
    throw new InnovationError("O pipeline deste board não tem estágios.", "PIPELINE_HAS_NO_STAGES");
  }
  return db.$transaction(async (tx) => {
    const idea = await tx.idea.create({
      data: {
        organizationId: board.organizationId,
        boardId: board.id,
        pipelineStageId: first.id,
        title: input.title,
        description: input.description ?? null,
        authorId: null,
        submitterName: input.submitterName?.trim() || null,
        submitterEmail: input.submitterEmail?.trim() || null,
        source: input.source,
      },
    });
    await recordActivity(tx, {
      organizationId: board.organizationId,
      entityType: "IDEA",
      entityId: idea.id,
      actorId: null,
      action: "CREATED",
      payload: { title: idea.title, source: input.source, public: true },
    });
    return idea;
  });
}

export async function toggleBoardPublicCapture(
  organizationId: string,
  boardId: string,
  enabled: boolean,
) {
  const { count } = await db.ideaBoard.updateMany({
    where: { id: boardId, organizationId },
    data: { publicCaptureEnabled: enabled },
  });
  if (count === 0) notFound("Board");
  return db.ideaBoard.findUniqueOrThrow({ where: { id: boardId } });
}

/**
 * Regenera o token público (recuperação de vazamento) — invalida a
 * URL/QR anterior. `crypto.randomUUID()` é global (Node 19+), sem
 * import de "node:crypto" — um `import` desse módulo builtin quebra
 * o bundle de client components que importam deste arquivo via
 * barrel (ver lib/modules/innovation/index.ts).
 */
export async function regenerateBoardPublicToken(organizationId: string, boardId: string) {
  await assertBoardInOrg(organizationId, boardId);
  return db.ideaBoard.update({
    where: { id: boardId },
    data: { publicToken: crypto.randomUUID() },
  });
}

// ── Painel de inovação (Fase 2) ─────────────────────────────────────

export type PainelFilters = {
  boardId?: string | null;
  /** "YYYY-MM"; inválido ou ausente cai nos últimos 12 meses. */
  fromParam?: string | null;
  toParam?: string | null;
};

/**
 * Dados do painel de inovação: funil de ideias, situação dos business cases
 * e previsto x realizado de benefícios. O funil e os casos mostram o estado
 * atual; os benefícios são filtrados pelo período. `boardId` de outra
 * organização vira NOT_FOUND.
 */
export async function getPainelData(
  organizationId: string,
  filters: PainelFilters,
  now: Date = new Date(),
) {
  const boardId = filters.boardId || null;
  if (boardId) {
    const board = await db.ideaBoard.findFirst({
      where: { id: boardId, organizationId },
      select: { id: true },
    });
    if (!board) notFound("Board");
  }

  const range = resolveMonthRange(filters.fromParam, filters.toParam, now);
  const bounds = monthRangeBounds(range);

  const [boards, ideas, cases, benefits] = await Promise.all([
    db.ideaBoard.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    }),
    db.idea.findMany({
      where: { organizationId, ...(boardId ? { boardId } : {}) },
      select: {
        updatedAt: true,
        pipelineStage: { select: { semantic: true } },
      },
    }),
    listBusinessCasesForPainel(organizationId, boardId),
    listBenefitRecordsForPainel(organizationId, { ...bounds, boardId }),
  ]);

  return {
    boards,
    boardId,
    range,
    pipeline: summarizePipeline(
      ideas.map((idea) => ({
        stageType: idea.pipelineStage.semantic,
        updatedAt: idea.updatedAt,
      })),
      now,
    ),
    businessCases: summarizeBusinessCases(cases),
    benefits: summarizeBenefits(benefits, range),
  };
}
