/*
  Warnings:

  - You are about to drop the `sessions` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_user_id_fkey";

-- 註：idx_recovery_* 三個索引保留（raw SQL 遷移所建，現已宣告於 schema.prisma 避免被視為漂移）

-- AlterTable
ALTER TABLE "field_values" ADD COLUMN     "value_json" JSONB;

-- DropTable
DROP TABLE "sessions";

-- AddForeignKey
ALTER TABLE "write_recovery_logs" ADD CONSTRAINT "write_recovery_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
