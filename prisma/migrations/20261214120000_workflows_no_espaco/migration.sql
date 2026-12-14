-- E1 (parte de dados): workflows passam a viver em pastas, listas somem e casos viram tarefas.
-- Dados de listas e retrospectivas são descartados (decisão aceita).

-- 1. Campos novos de Workflow (pasta obrigatória ao final).
ALTER TABLE "Workflow" ADD COLUMN "folderId" TEXT;
ALTER TABLE "Workflow" ADD COLUMN "order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Workflow" ADD COLUMN "viewConfig" JSONB;

-- Workflows sem pasta vão para a primeira pasta da organização; sem pasta, cria Geral/Workflows.
DO $$
DECLARE
  org RECORD;
  fid TEXT;
  wsid TEXT;
  spid TEXT;
BEGIN
  FOR org IN SELECT DISTINCT "organizationId" AS id FROM "Workflow" LOOP
    SELECT f.id INTO fid
      FROM "Folder" f JOIN "Space" s ON s.id = f."spaceId"
     WHERE f."organizationId" = org.id
     ORDER BY s."order", f."order", f."createdAt"
     LIMIT 1;
    IF fid IS NULL THEN
      wsid := 'ws_mig_' || md5(org.id || random()::text);
      spid := 'sp_mig_' || md5(org.id || random()::text);
      fid := 'fd_mig_' || md5(org.id || random()::text);
      INSERT INTO "Workspace" (id, "organizationId", name, "createdAt", "updatedAt")
        VALUES (wsid, org.id, 'Geral', NOW(), NOW());
      INSERT INTO "Space" (id, "organizationId", "workspaceId", name, "order", "createdAt", "updatedAt")
        VALUES (spid, org.id, wsid, 'Geral', 0, NOW(), NOW());
      INSERT INTO "Folder" (id, "organizationId", "spaceId", name, "order", "createdAt", "updatedAt")
        VALUES (fid, org.id, spid, 'Workflows', 0, NOW(), NOW());
    END IF;
    UPDATE "Workflow" SET "folderId" = fid WHERE "organizationId" = org.id AND "folderId" IS NULL;
  END LOOP;
END $$;
ALTER TABLE "Workflow" ALTER COLUMN "folderId" SET NOT NULL;

-- 2. Listas: retrospectivas e vínculos de projeto são descartados.
UPDATE "BusinessCase" SET "generatedListId" = NULL WHERE "generatedListId" IS NOT NULL;
DELETE FROM "ProjectRetrospective";

-- 3. Tarefas das listas são descartadas (aceito). Depois, as listas e os pipelines de tarefas.
ALTER TABLE "Task" ALTER COLUMN "listId" DROP NOT NULL;
DELETE FROM "Task" WHERE "listId" IS NOT NULL;
DELETE FROM "List";
DELETE FROM "PipelinePhase" WHERE "pipelineId" IN (SELECT id FROM "Pipeline" WHERE kind = 'TASK');
DELETE FROM "Pipeline" WHERE kind = 'TASK';

-- 4. Casos viram tarefas do workflow, com o mesmo id (referências continuam válidas).
ALTER TABLE "Task" ADD COLUMN "workflowId" TEXT;
ALTER TABLE "Task" ADD COLUMN "identifier" TEXT;
ALTER TABLE "Task" ADD COLUMN "flagColor" TEXT;
ALTER TABLE "Task" ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "createdById" TEXT;

INSERT INTO "Task" (id, "organizationId", "listId", "workflowId", "parentTaskId", title, description, status,
                    priority, "assigneeId", "dueDate", "startDate", "order", "isMilestone", recurrence,
                    "recurrenceSpawnedId", "phaseId", "createdAt", "updatedAt", identifier, "flagColor",
                    "completedAt", "createdById")
SELECT c.id, c."organizationId", NULL, c."workflowId", NULL,
       COALESCE(c.identifier, 'Caso sem identificação'), NULL,
       CASE WHEN c."completedAt" IS NOT NULL THEN 'done'
            WHEN p.semantic IN ('todo', 'in_progress', 'review', 'done') THEN p.semantic
            ELSE 'in_progress' END,
       NULL, NULL, NULL, NULL, 0, false, NULL, NULL,
       c."currentStageId", c."createdAt", c."updatedAt",
       c.identifier, c."flagColor", c."completedAt", c."createdById"
  FROM "WorkflowCase" c
  JOIN "PipelinePhase" p ON p.id = c."currentStageId";

-- 5. Tabelas filhas passam a apontar para a tarefa (mesmo id).
ALTER TABLE "FormSubmission" RENAME COLUMN "caseId" TO "taskId";
ALTER TABLE "WorkflowCaseTransition" RENAME COLUMN "caseId" TO "taskId";
ALTER TABLE "WorkflowAutomationRun" RENAME COLUMN "caseId" TO "taskId";
ALTER TABLE "WorkflowNotification" RENAME COLUMN "caseId" TO "taskId";

-- E1 (parte estrutural, gerada pelo Prisma a partir do schema)
-- DropForeignKey
ALTER TABLE "BusinessCase" DROP CONSTRAINT "BusinessCase_generatedListId_fkey";

-- DropForeignKey
ALTER TABLE "FormSubmission" DROP CONSTRAINT "FormSubmission_caseId_fkey";

-- DropForeignKey
ALTER TABLE "List" DROP CONSTRAINT "List_folderId_fkey";

-- DropForeignKey
ALTER TABLE "List" DROP CONSTRAINT "List_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "List" DROP CONSTRAINT "List_pipelineId_fkey";

-- DropForeignKey
ALTER TABLE "ProjectRetrospective" DROP CONSTRAINT "ProjectRetrospective_listId_fkey";

-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_listId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowAutomationRun" DROP CONSTRAINT "WorkflowAutomationRun_caseId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowCase" DROP CONSTRAINT "WorkflowCase_createdById_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowCase" DROP CONSTRAINT "WorkflowCase_currentStageId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowCase" DROP CONSTRAINT "WorkflowCase_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowCase" DROP CONSTRAINT "WorkflowCase_workflowId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowCaseTransition" DROP CONSTRAINT "WorkflowCaseTransition_caseId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowNotification" DROP CONSTRAINT "WorkflowNotification_caseId_fkey";

-- DropIndex
DROP INDEX "BusinessCase_generatedListId_key";

-- DropIndex
DROP INDEX "ProjectRetrospective_listId_key";

-- DropIndex
DROP INDEX "Task_listId_idx";

-- AlterTable
ALTER TABLE "BusinessCase" DROP COLUMN "generatedListId",
ADD COLUMN     "generatedWorkflowId" TEXT;

-- AlterTable
ALTER TABLE "ProjectRetrospective" DROP COLUMN "listId",
ADD COLUMN     "workflowId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Task" DROP COLUMN "listId",
ALTER COLUMN "workflowId" SET NOT NULL;

-- DropTable
DROP TABLE "List";

-- DropTable
DROP TABLE "WorkflowCase";

-- CreateIndex
CREATE UNIQUE INDEX "BusinessCase_generatedWorkflowId_key" ON "BusinessCase"("generatedWorkflowId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRetrospective_workflowId_key" ON "ProjectRetrospective"("workflowId");

-- CreateIndex
CREATE INDEX "Task_workflowId_idx" ON "Task"("workflowId");

-- CreateIndex
CREATE INDEX "Task_workflowId_identifier_idx" ON "Task"("workflowId", "identifier");

-- CreateIndex
CREATE INDEX "Workflow_folderId_idx" ON "Workflow"("folderId");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessCase" ADD CONSTRAINT "BusinessCase_generatedWorkflowId_fkey" FOREIGN KEY ("generatedWorkflowId") REFERENCES "Workflow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormSubmission" ADD CONSTRAINT "FormSubmission_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "Folder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowCaseTransition" ADD CONSTRAINT "WorkflowCaseTransition_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotification" ADD CONSTRAINT "WorkflowNotification_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetrospective" ADD CONSTRAINT "ProjectRetrospective_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "FormSubmission_caseId_idx" RENAME TO "FormSubmission_taskId_idx";

-- RenameIndex
ALTER INDEX "WorkflowAutomationRun_automationId_caseId_triggeredBy_idx" RENAME TO "WorkflowAutomationRun_automationId_taskId_triggeredBy_idx";

-- RenameIndex
ALTER INDEX "WorkflowAutomationRun_caseId_idx" RENAME TO "WorkflowAutomationRun_taskId_idx";

-- RenameIndex
ALTER INDEX "WorkflowCaseTransition_caseId_idx" RENAME TO "WorkflowCaseTransition_taskId_idx";

-- RenameIndex
ALTER INDEX "WorkflowNotification_caseId_idx" RENAME TO "WorkflowNotification_taskId_idx";

