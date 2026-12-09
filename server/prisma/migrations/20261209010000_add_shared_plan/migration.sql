-- CreateTable
CREATE TABLE "SharedPlan" (
    "code" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "importCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedPlan_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE INDEX "SharedPlan_creatorId_createdAt_idx" ON "SharedPlan"("creatorId", "createdAt");
