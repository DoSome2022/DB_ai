import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 不再自動讀 .env；此處載入 .env.local（Next.js 慣例，進 .gitignore）
config({ path: ['.env.local', '.env'] });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
