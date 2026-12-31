-- CreateTable
CREATE TABLE "pending_creations" (
    "id" UUID NOT NULL,
    "document_id" UUID,
    "kind" TEXT NOT NULL DEFAULT 'entity_type',
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_creations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pending_creations_status_idx" ON "pending_creations"("status");

-- AddForeignKey
ALTER TABLE "pending_creations" ADD CONSTRAINT "pending_creations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
