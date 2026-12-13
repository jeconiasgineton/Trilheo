-- CreateTable
CREATE TABLE "WorkflowNotificationRead" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowNotificationRead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkflowNotificationRead_organizationId_idx" ON "WorkflowNotificationRead"("organizationId");

-- CreateIndex
CREATE INDEX "WorkflowNotificationRead_userId_idx" ON "WorkflowNotificationRead"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowNotificationRead_notificationId_userId_key" ON "WorkflowNotificationRead"("notificationId", "userId");

-- AddForeignKey
ALTER TABLE "WorkflowNotificationRead" ADD CONSTRAINT "WorkflowNotificationRead_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotificationRead" ADD CONSTRAINT "WorkflowNotificationRead_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "WorkflowNotification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowNotificationRead" ADD CONSTRAINT "WorkflowNotificationRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
