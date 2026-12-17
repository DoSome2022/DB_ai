import { config } from 'dotenv';

// 非 Next.js 執行環境（tsx 腳本、Prisma 外工具）載入 .env.local。
// Next.js 執行時期由框架自帶 loader 注入，此處重複載入無副作用。
config({ path: ['.env.local', '.env'] });
