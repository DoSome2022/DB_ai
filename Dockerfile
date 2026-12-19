# ── builder：安裝依賴 + prisma generate + next build ──────────────
# 此階段同時作為 compose 中 migrate 一次性服務的映像（含 prisma CLI 與遷移檔）
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
# postinstall 會執行 prisma generate（+ .js 匯入修正）→ 先備齊 prisma/ 與 config
COPY prisma.config.ts ./prisma.config.ts
COPY prisma ./prisma
COPY scripts/fix-prisma-imports.mjs ./scripts/fix-prisma-imports.mjs
RUN npm ci

COPY tsconfig.json next-env.d.ts next.config.js ./
COPY cache-handler.mjs ./cache-handler.mjs
COPY src ./src
COPY public ./public

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ── 運行映像：只複製 standalone / static / public，非 root 運行 ────
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# 非 root 用戶（harness：nextjs UID 1001）
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# cacheHandler 由 config 以相對路徑引用，standalone 追蹤不到 → 手動複製
COPY --from=builder --chown=nextjs:nodejs /app/cache-handler.mjs ./cache-handler.mjs

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
