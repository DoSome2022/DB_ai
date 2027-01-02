-- CreateTable
CREATE TABLE "wa_bindings" (
    "id" UUID NOT NULL,
    "wa_sender_id" TEXT NOT NULL,
    "user_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "verification_code_hash" TEXT,
    "code_expires_at" TIMESTAMP(3),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_bindings_wa_sender_id_key" ON "wa_bindings"("wa_sender_id");

-- CreateIndex
CREATE INDEX "wa_bindings_status_idx" ON "wa_bindings"("status");

-- AddForeignKey
ALTER TABLE "wa_bindings" ADD CONSTRAINT "wa_bindings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
