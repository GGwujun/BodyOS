-- AlterTable
ALTER TABLE "TrainingReminder" ADD COLUMN "eveningEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "eveningTime" TEXT NOT NULL DEFAULT '20:30',
ADD COLUMN "eveningLastSentOn" TEXT;
