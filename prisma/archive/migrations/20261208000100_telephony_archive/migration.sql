CREATE TABLE "ArchiveCatalog" (
    "id" INTEGER NOT NULL PRIMARY KEY,
    "revision" INTEGER NOT NULL,
    "rootFingerprint" TEXT
);
INSERT INTO "ArchiveCatalog" ("id", "revision") VALUES (1, 0);

CREATE TABLE "ArchiveRecording" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "relativePath" TEXT NOT NULL,
    "localAt" TEXT NOT NULL,
    "dateSource" TEXT NOT NULL,
    "operatorKey" TEXT NOT NULL,
    "customerCode" INTEGER,
    "mediaFormat" TEXT NOT NULL,
    "byteLength" BIGINT NOT NULL,
    "modifiedNs" BIGINT NOT NULL,
    "changedNs" BIGINT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "ambiguous" BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX "ArchiveRecording_relativePath_key" ON "ArchiveRecording"("relativePath");
CREATE INDEX "ArchiveRecording_localAt_id_idx" ON "ArchiveRecording"("localAt", "id");
