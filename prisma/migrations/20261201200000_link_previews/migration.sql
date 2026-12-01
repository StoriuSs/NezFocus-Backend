-- Link previews of messages (REQ-MSG-11, D-116, D-266).

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "embeds" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "LinkImage" (
    "urlHash" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "usedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkImage_pkey" PRIMARY KEY ("urlHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "LinkImage_key_key" ON "LinkImage"("key");

-- CreateIndex
CREATE INDEX "LinkImage_usedAt_idx" ON "LinkImage"("usedAt");

-- Whether any message still shows an image: the clean-up asks
-- "embeds" @> '[{"image": {"key": ...}}]' (jsonb_path_ops answers @> only,
-- and is smaller than the default class). Only messages with a card.
CREATE INDEX "Message_embeds_idx" ON "Message" USING GIN ("embeds" jsonb_path_ops) WHERE "embeds" <> '[]';
