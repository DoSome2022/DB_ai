-- 類型分組（T-022）：entity_types 加 parent_type_id 自引用（SET NULL）
ALTER TABLE "entity_types" ADD COLUMN "parent_type_id" UUID;

CREATE INDEX "entity_types_parent_type_id_idx" ON "entity_types"("parent_type_id");

ALTER TABLE "entity_types" ADD CONSTRAINT "entity_types_parent_type_id_fkey"
  FOREIGN KEY ("parent_type_id") REFERENCES "entity_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
