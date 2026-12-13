-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "recurrence" JSONB,
ADD COLUMN     "recurrenceSpawnedId" TEXT;
