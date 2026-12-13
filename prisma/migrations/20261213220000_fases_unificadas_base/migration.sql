-- AlterTable
ALTER TABLE "List" ADD COLUMN     "pipelineId" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "phaseId" TEXT;

-- CreateTable
CREATE TABLE "Pipeline" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pipeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PipelinePhase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pipelineId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "color" TEXT,
    "semantic" TEXT NOT NULL DEFAULT 'custom',
    "isFinal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PipelinePhase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Pipeline_organizationId_idx" ON "Pipeline"("organizationId");

-- CreateIndex
CREATE INDEX "PipelinePhase_organizationId_idx" ON "PipelinePhase"("organizationId");

-- CreateIndex
CREATE INDEX "PipelinePhase_pipelineId_order_idx" ON "PipelinePhase"("pipelineId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "List_pipelineId_key" ON "List"("pipelineId");

-- AddForeignKey
ALTER TABLE "List" ADD CONSTRAINT "List_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "PipelinePhase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pipeline" ADD CONSTRAINT "Pipeline_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelinePhase" ADD CONSTRAINT "PipelinePhase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelinePhase" ADD CONSTRAINT "PipelinePhase_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────────────────────────────────────────────────────────────────────
-- Backfill (F1): copia os dados existentes para o modelo unificado.
-- Ideias e workflows mantêm os ids originais. Cada lista ganha um pipeline de
-- tarefas com as cinco fases padrão, e cada tarefa aponta para a fase que
-- corresponde ao seu status.
-- ───────────────────────────────────────────────────────────────────────────

-- 1) Pipelines de ideias (mesmo id do IdeaPipeline)
INSERT INTO "Pipeline" ("id", "organizationId", "kind", "name", "createdAt", "updatedAt")
SELECT ip."id", ip."organizationId", 'IDEA', ip."name", ip."createdAt", ip."updatedAt"
FROM "IdeaPipeline" ip;

-- 2) Fases de ideias (mesmo id do IdeaPipelineStage; stageType vira semantic)
INSERT INTO "PipelinePhase" ("id", "organizationId", "pipelineId", "name", "order", "color", "semantic", "isFinal", "createdAt", "updatedAt")
SELECT s."id", s."organizationId", s."pipelineId", s."name", s."order", s."color", s."stageType", s."isFinal", s."createdAt", s."updatedAt"
FROM "IdeaPipelineStage" s;

-- 3) Pipelines de workflow (mesmo id do Workflow)
INSERT INTO "Pipeline" ("id", "organizationId", "kind", "name", "createdAt", "updatedAt")
SELECT w."id", w."organizationId", 'WORKFLOW', w."name", w."createdAt", w."updatedAt"
FROM "Workflow" w;

-- 4) Fases de workflow (mesmo id do WorkflowStage; sem tipo, então "custom")
INSERT INTO "PipelinePhase" ("id", "organizationId", "pipelineId", "name", "order", "color", "semantic", "isFinal", "createdAt", "updatedAt")
SELECT s."id", s."organizationId", s."workflowId", s."name", s."order", s."color", 'custom', false, s."createdAt", s."updatedAt"
FROM "WorkflowStage" s;

-- 5) Pipeline de tarefas por lista
INSERT INTO "Pipeline" ("id", "organizationId", "kind", "name", "createdAt", "updatedAt")
SELECT 'pl_' || l."id", l."organizationId", 'TASK', 'Tarefas: ' || l."name", l."createdAt", l."updatedAt"
FROM "List" l;

-- 6) Cinco fases padrão por lista (mesmos status de hoje)
INSERT INTO "PipelinePhase" ("id", "organizationId", "pipelineId", "name", "order", "color", "semantic", "isFinal", "createdAt", "updatedAt")
SELECT 'ph_' || l."id" || '_' || v.semantic, l."organizationId", 'pl_' || l."id", v.name, v.ord, NULL, v.semantic, v.semantic = 'done', l."createdAt", l."updatedAt"
FROM "List" l
CROSS JOIN (VALUES
  ('backlog', 'Backlog', 0),
  ('todo', 'A Fazer', 1),
  ('in_progress', 'Em Andamento', 2),
  ('review', 'Revisão', 3),
  ('done', 'Concluído', 4)
) AS v(semantic, name, ord);

-- 7) Ligar listas ao pipeline e tarefas à fase
UPDATE "List" SET "pipelineId" = 'pl_' || "id" WHERE "pipelineId" IS NULL;

UPDATE "Task" t
SET "phaseId" = 'ph_' || t."listId" || '_' ||
  CASE WHEN t."status" IN ('backlog', 'todo', 'in_progress', 'review', 'done') THEN t."status" ELSE 'backlog' END
WHERE t."phaseId" IS NULL;
