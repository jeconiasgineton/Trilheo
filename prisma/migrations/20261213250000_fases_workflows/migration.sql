-- F5: workflows usam PipelinePhase. Os ids das etapas foram preservados no backfill da F1
-- (pipeline de mesmo id do Workflow), então estas FKs apontam para linhas que já existem.

-- FormSubmission.stageId
ALTER TABLE "FormSubmission" DROP CONSTRAINT "FormSubmission_stageId_fkey";
ALTER TABLE "FormSubmission" ADD CONSTRAINT "FormSubmission_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "PipelinePhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- WorkflowStageForm.stageId
ALTER TABLE "WorkflowStageForm" DROP CONSTRAINT "WorkflowStageForm_stageId_fkey";
ALTER TABLE "WorkflowStageForm" ADD CONSTRAINT "WorkflowStageForm_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "PipelinePhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- WorkflowCase.currentStageId
ALTER TABLE "WorkflowCase" DROP CONSTRAINT "WorkflowCase_currentStageId_fkey";
ALTER TABLE "WorkflowCase" ADD CONSTRAINT "WorkflowCase_currentStageId_fkey" FOREIGN KEY ("currentStageId") REFERENCES "PipelinePhase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- WorkflowCaseTransition.fromStageId / toStageId
ALTER TABLE "WorkflowCaseTransition" DROP CONSTRAINT "WorkflowCaseTransition_fromStageId_fkey";
ALTER TABLE "WorkflowCaseTransition" ADD CONSTRAINT "WorkflowCaseTransition_fromStageId_fkey" FOREIGN KEY ("fromStageId") REFERENCES "PipelinePhase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkflowCaseTransition" DROP CONSTRAINT "WorkflowCaseTransition_toStageId_fkey";
ALTER TABLE "WorkflowCaseTransition" ADD CONSTRAINT "WorkflowCaseTransition_toStageId_fkey" FOREIGN KEY ("toStageId") REFERENCES "PipelinePhase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
