-- AlterTable
ALTER TABLE "WorkflowCase" ADD COLUMN     "flagColor" TEXT;

-- AlterTable
ALTER TABLE "WorkflowCaseTransition" ADD COLUMN     "automationId" TEXT;

-- CreateTable
CREATE TABLE "WorkflowAutomation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "triggerType" TEXT NOT NULL,
    "triggerConfig" JSONB NOT NULL,
    "actionType" TEXT NOT NULL,
    "actionConfig" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowAutomationRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "triggeredBy" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowAutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowNotification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkflowAutomation_organizationId_idx" ON "WorkflowAutomation"("organizationId");

-- CreateIndex
CREATE INDEX "WorkflowAutomation_workflowId_idx" ON "WorkflowAutomation"("workflowId");

-- CreateIndex
CREATE INDEX "WorkflowAutomationRun_organizationId_idx" ON "WorkflowAutomationRun"("organizationId");

-- CreateIndex
CREATE INDEX "WorkflowAutomationRun_automationId_caseId_triggeredBy_idx" ON "WorkflowAutomationRun"("automationId", "caseId", "triggeredBy");

-- CreateIndex
CREATE INDEX "WorkflowAutomationRun_caseId_idx" ON "WorkflowAutomationRun"("caseId");

-- CreateIndex
CREATE INDEX "WorkflowNotification_organizationId_idx" ON "WorkflowNotification"("organizationId");

-- CreateIndex
CREATE INDEX "WorkflowNotification_groupId_createdAt_idx" ON "WorkflowNotification"("groupId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkflowNotification_caseId_idx" ON "WorkflowNotification"("caseId");

-- CreateIndex
CREATE INDEX "WorkflowCaseTransition_automationId_idx" ON "WorkflowCaseTransition"("automationId");

-- AddForeignKey
ALTER TABLE "WorkflowCaseTransition" ADD CONSTRAINT "WorkflowCaseTransition_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "WorkflowAutomation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomation" ADD CONSTRAINT "WorkflowAutomation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomation" ADD CONSTRAINT "WorkflowAutomation_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "WorkflowAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "WorkflowCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotification" ADD CONSTRAINT "WorkflowNotification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotification" ADD CONSTRAINT "WorkflowNotification_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotification" ADD CONSTRAINT "WorkflowNotification_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "WorkflowCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotification" ADD CONSTRAINT "WorkflowNotification_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
