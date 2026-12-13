-- CreateTable
CREATE TABLE "ProjectRetrospective" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "businessCaseId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "problemType" TEXT,
    "whatWorked" TEXT NOT NULL,
    "whatDidnt" TEXT NOT NULL,
    "replicate" TEXT NOT NULL,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectRetrospective_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRetrospective_listId_key" ON "ProjectRetrospective"("listId");

-- CreateIndex
CREATE INDEX "ProjectRetrospective_organizationId_idx" ON "ProjectRetrospective"("organizationId");

-- CreateIndex
CREATE INDEX "ProjectRetrospective_businessCaseId_idx" ON "ProjectRetrospective"("businessCaseId");

-- AddForeignKey
ALTER TABLE "ProjectRetrospective" ADD CONSTRAINT "ProjectRetrospective_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetrospective" ADD CONSTRAINT "ProjectRetrospective_listId_fkey" FOREIGN KEY ("listId") REFERENCES "List"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetrospective" ADD CONSTRAINT "ProjectRetrospective_businessCaseId_fkey" FOREIGN KEY ("businessCaseId") REFERENCES "BusinessCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetrospective" ADD CONSTRAINT "ProjectRetrospective_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
