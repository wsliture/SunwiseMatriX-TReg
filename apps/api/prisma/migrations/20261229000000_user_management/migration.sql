ALTER TABLE "User"
    ADD COLUMN "displayName" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "department" TEXT,
    ADD COLUMN "remark" TEXT,
    ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "lastLoginAt" TIMESTAMP(3),
    ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "User" SET "displayName" = "username", "updatedAt" = "createdAt";
