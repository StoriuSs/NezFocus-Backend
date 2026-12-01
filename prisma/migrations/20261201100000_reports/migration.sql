-- Reports of a message or a profile in a server (REQ-SAFE-01, D-112 -> D-114,
-- D-259, D-264).

-- CreateEnum
CREATE TYPE "ReportTargetKind" AS ENUM ('message', 'profile');

-- CreateEnum
CREATE TYPE "ReportTargetStatus" AS ENUM ('open', 'dismissed', 'actioned');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('spam', 'cheating', 'harassment', 'sensitive', 'scam', 'offensive_profile', 'impersonation', 'other');

-- CreateTable
CREATE TABLE "ReportTarget" (
    "id" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "kind" "ReportTargetKind" NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT,
    "messageId" TEXT,
    "snapshot" JSONB NOT NULL,
    "status" "ReportTargetStatus" NOT NULL DEFAULT 'open',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMPTZ(6),
    "resolution" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportFile" (
    "key" TEXT NOT NULL,
    "targetId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportFile_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "ReportTarget_serverId_status_createdAt_idx" ON "ReportTarget"("serverId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ReportTarget_serverId_status_resolvedAt_idx" ON "ReportTarget"("serverId", "status", "resolvedAt");

-- CreateIndex
CREATE INDEX "ReportTarget_messageId_idx" ON "ReportTarget"("messageId");

-- CreateIndex
CREATE INDEX "ReportTarget_userId_idx" ON "ReportTarget"("userId");

-- CreateIndex
CREATE INDEX "ReportTarget_resolvedById_idx" ON "ReportTarget"("resolvedById");

-- CreateIndex
CREATE INDEX "Report_reporterId_idx" ON "Report"("reporterId");

-- CreateIndex
CREATE UNIQUE INDEX "Report_targetId_reporterId_key" ON "Report"("targetId", "reporterId");

-- CreateIndex
CREATE INDEX "ReportFile_targetId_idx" ON "ReportFile"("targetId");

-- AddForeignKey
ALTER TABLE "ReportTarget" ADD CONSTRAINT "ReportTarget_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTarget" ADD CONSTRAINT "ReportTarget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTarget" ADD CONSTRAINT "ReportTarget_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "ReportTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportFile" ADD CONSTRAINT "ReportFile_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "ReportTarget"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One open target per message and per profile in a server (SRS 7.2): a second
-- report of it joins the open one; one handled lets a new one open.
CREATE UNIQUE INDEX "ReportTarget_open_message_key" ON "ReportTarget"("messageId")
    WHERE "status" = 'open' AND "kind" = 'message';
CREATE UNIQUE INDEX "ReportTarget_open_profile_key" ON "ReportTarget"("serverId", "userId")
    WHERE "status" = 'open' AND "kind" = 'profile';

-- A message target names its message and channel, a profile neither; an open
-- target is handled by no one yet, a closed one says when and what.
ALTER TABLE "ReportTarget" ADD CONSTRAINT "ReportTarget_links_check" CHECK (
    CASE "kind"
        WHEN 'message' THEN "messageId" IS NOT NULL AND "channelId" IS NOT NULL
        ELSE "messageId" IS NULL AND "channelId" IS NULL
    END
    AND CASE "status"
        WHEN 'open' THEN "resolvedAt" IS NULL AND "resolvedById" IS NULL AND "resolution" IS NULL
        ELSE "resolvedAt" IS NOT NULL AND "resolution" IS NOT NULL
    END
);

-- At most 500 characters (REQ-SAFE-01).
ALTER TABLE "Report" ADD CONSTRAINT "Report_description_check" CHECK (char_length("description") <= 500);

-- Which links each kind of item has (20261124100000_social), now with the two
-- report items: reports_pending names only its server; report_reviewed its
-- server, and the channel of a reported message. Neither names who acted.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_links_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_links_check" CHECK (
    CASE
        WHEN "type" IN ('mention', 'reply')
            THEN "serverId" IS NOT NULL
                AND "messageId" IS NOT NULL AND "channelId" IS NOT NULL AND "taskId" IS NULL
        WHEN "type" IN ('task_assigned', 'task_reminder', 'task_unassigned')
            THEN "serverId" IS NOT NULL
                AND "taskId" IS NOT NULL AND "channelId" IS NOT NULL AND "messageId" IS NULL
        WHEN "type" = 'missed_call'
            THEN "serverId" IS NULL AND "actorId" IS NOT NULL
                AND "messageId" IS NOT NULL AND "channelId" IS NOT NULL AND "taskId" IS NULL
        WHEN "type" IN ('friend_request', 'friend_accepted')
            THEN "serverId" IS NULL AND "actorId" IS NOT NULL
                AND "channelId" IS NULL AND "messageId" IS NULL AND "taskId" IS NULL
        WHEN "type" = 'report_reviewed'
            THEN "serverId" IS NOT NULL AND "messageId" IS NULL AND "taskId" IS NULL
        ELSE "serverId" IS NOT NULL
            AND "channelId" IS NULL AND "messageId" IS NULL AND "taskId" IS NULL
    END
    -- A moderation item never names the moderator (REQ-ROLE-04), nor a report item anyone.
    AND ("type" NOT IN ('moderation', 'reports_pending', 'report_reviewed') OR "actorId" IS NULL)
);
