-- AlterTable
ALTER TABLE "Task" ALTER COLUMN "phaseId" SET NOT NULL;


-- Fase de tarefas (F3): a fase passa a ser obrigatória. O backfill (F1) já preencheu
-- todas as tarefas e os caminhos de criação, recorrência e movimentação gravam a fase.
