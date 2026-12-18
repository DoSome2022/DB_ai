// 首個 admin：憑證從環境變數讀取，禁止寫死（docs/AUTH.md）
// 執行：ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... npm run db:seed
import '../src/lib/env';
import { prisma } from '../src/lib/db';
import { hashPassword } from '../src/lib/password';

async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('ADMIN_EMAIL / ADMIN_PASSWORD 必須從環境變數提供（seed 不寫死憑證）');
  }
  if (password.length < 10) {
    throw new Error('ADMIN_PASSWORD 長度至少 10 字元');
  }
  const passwordHash = await hashPassword(password);
  const admin = await prisma.user.upsert({
    where: { email },
    create: { email, name: 'Admin', role: 'admin', passwordHash },
    update: { role: 'admin', passwordHash },
  });
  console.log(`admin ready: ${admin.email} (id=${admin.id})`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect?.().catch(() => {}));
