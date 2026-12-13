-- DropForeignKey
ALTER TABLE "Idea" DROP CONSTRAINT "Idea_pipelineStageId_fkey";

-- AddForeignKey
ALTER TABLE "Idea" ADD CONSTRAINT "Idea_pipelineStageId_fkey" FOREIGN KEY ("pipelineStageId") REFERENCES "PipelinePhase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

