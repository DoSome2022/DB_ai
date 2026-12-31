# Debug 记录

## 2026-12-17 — sessions 表建了又刪
- **现象**：初版 Schema 建有 `sessions` 表；新版文檔（AUTH.md / SCHEMA.md / harness）明確「不建 sessions 表」，驗證清單要求無 sessions 表
- **排查**：初版建表的理由是 Auth.js v5 Prisma Adapter 的型別介面包含 Session 模型，JWT 策略下 runtime 不會用到；新版文檔把無狀態定為硬約束，優於型別便利
- **根因**：文檔演進——sessions 從「可不建」升級為「禁止建」
- **解决**：遷移 `align_new_docs` 移除 Session 模型與 sessions 表；Auth.js 接線（T-005）時若 Adapter 型別要求 Session，用型別層處理（如 modelMapping/局部 Adapter），不得回頭建表
- **教训**：文檔層級有硬約束時，先遷就約束，工具鏈摩擦在型別層解決

## 2026-12-17 — Prisma 遷移想刪掉 raw SQL 建的索引
- **现象**：`prisma migrate dev --create-only` 產生的對齊遷移中，出現 `DROP INDEX idx_recovery_created/entity/user`
- **排查**：三個索引是 custom_indexes 遷移用 raw SQL 建的，未宣告在 schema.prisma；Prisma schema engine 無法表達 partial/函數式索引所以忽略它們，但對「可表達的普通索引」視為漂移要刪除
- **根因**：raw SQL 遷移建立的普通索引未同步宣告回 schema.prisma
- **解决**：三個索引用 `@@index(..., map: "idx_...")` 宣告進 schema.prisma，並從對齊遷移中移除 DROP 語句；partial（idx_recovery_status_retry）與函數式（idx_users_email_lower）Prisma 表達不了，保留在 raw SQL 遷移
- **教训**：所有 Prisma 可表達的索引一律宣告在 schema；raw SQL 只留 Prisma 表達不了的（partial/函數式/表達式索引）

## 2026-12-17 — Turbopack 無法解析 .js 後綴相對匯入
- **现象**：`next build`（Turbopack）報 `Module not found: Can't resolve '../../../lib/db.js'`；tsc（moduleResolution bundler）卻通過
- **根因**：Turbopack 不做 `.js → .ts` 重映射，而 Prisma 7 生成的 client 與本專案 lib 程式碼使用 `.js` 後綴相對匯入（NodeNext 慣例）
- **解决**：src/ 與 scripts/ 全部相對匯入去後綴；`scripts/fix-prisma-imports.mjs` 在 prisma generate 後修正生成碼（掛進 postinstall 與 db:generate）
- **教训**：Next 16 Turbopack 專案裡相對匯入一律無後綴；prisma generate 後必須跑修正腳本

## 2026-12-17 — next.config CJS/ESM 衝突與 Next build 期執行模組頂層
- **现象**：`module is not defined`（package.json `"type": "module"` 下 next.config.js 用 module.exports）；改 .cjs 又被拒（Next 16 只收 .js/.mjs/.ts）。後續容器內 build 失敗：collect page data 時 db.ts 頂層建立 PrismaClient 拋 `DATABASE_URL 未設定`
- **根因**：Next 16 組態須 ESM 語法；且 build 期會執行路由模組頂層，不得在建置階段要求運行期機密
- **解决**：next.config.js 改 ESM（export default）；db.ts 改惰性建立（Proxy + 首次使用才建 client）
- **教训**：build 不應依賴 DATABASE_URL 等運行期環境；Next 16 組態用 ESM

## 2026-12-17 — ioredis 在 health check 中「already connecting」與 Turbopack 打包破壞
- **现象**：容器內 /api/health 的 redis 恆為 disconnected；容器內直接跑 ioredis 卻 PONG 正常。錯誤訊息：`Redis is already connecting/connected`
- **根因**：兩個疊加問題——(1) Turbopack 打包 ioredis 破壞其動態 require，需 `serverExternalPackages: ["ioredis"]`；(2) 每個請求都呼叫 `connect()`，連線中/已連線時 ioredis v6 直接拋錯
- **解决**：next.config 設 serverExternalPackages；health check 改事件驅動 `waitForReady`（首次觸發連線、並發請求共用同一連線過程、timeout 收斂）
- **教训**：含動態 require 的 Node 套件（ioredis）在 Turbopack 下需聲明外部；重複呼叫 connect() 不冪等，以 ready 事件為準

## 2026-12-17 — compose 共用 image 名稱被 builder target 覆蓋
- **现象**：db-nextjs 容器重啟循環，/app 內是 builder 內容（無 server.js）
- **根因**：migrate（target: builder）與 nextjs（runner）共用 image: db-nextjs，後建者覆蓋前者
- **解决**：migrate 改用獨立映像名 db-nextjs-migrate
- **教训**：compose 多服務共用映像時，不同 build target 必須用不同 image 名稱

## 2026-12-17 — 開發機 80 埠被其他專案佔用
- **现象**：NPM 綁 80 失敗（docker 其他容器已佔用 80）
- **解决**：開發機暫用 8081:80 / 8444:443 對映，compose 註明正式部署改回 80/443（HTTP-01 驗證需 80）
- **教训**：共享開發機上多專案端口需錯開；正式拓撲仍以 harness 的 80/443 為準

## 2026-12-18 — Auth.js v5 + 無 sessions 表的型別摩擦
- **现象**：`PrismaAdapter(prisma)` 型別錯誤——Prisma 7 `prisma-client` generator 的 PrismaClient 型別與 adapter 預期的 TypeMap 不符；且本專案已依無狀態硬約束移除 sessions 表（adapter 型別仍含 Session 模型）
- **排查**：JWT 策略下 adapter 的 session 方法（createSession/updateSession/deleteSession）永不會被呼叫，摩擦純在型別層
- **解决**：`PrismaAdapter(prisma as unknown as Parameters<typeof PrismaAdapter>[0]) as Adapter` 型別層橋接，**不回頭建 sessions 表**（T-004 已移除）
- **教训**：硬約束優先；工具鏈型別摩擦在型別層解決並註明理由

## 2026-12-18 — Auth.js v5 的 TTL 以 Expires 而非 Max-Age 輸出
- **现象**：登入 Set-Cookie 為 `auth_token=...; Path=/; Expires=<now+15m>; HttpOnly; Secure; SameSite=Lax`，無 Max-Age；驗證測試原斷言 Max-Age=900 失敗
- **根因**：Auth.js v5 序列化 session cookie 用 Expires（值 = now + session.maxAge）
- **解决**：測試改為解析 Expires 並斷言 TTL ≈ 900s（±10s）
- **教训**：框架 cookie 序列化細節以實測為準；TTL 語意（15 分鐘失效）不變

## 2026-12-18 — NPM v2.14 初次設定：setup API 404，正解是環境變數 bootstrap
- **现象**：NPM 全新資料卷（user 表空、setup:false），`/api/setup` POST 404；前端安裝精靈只能手動走 UI
- **排查**：讀容器內 `/app/setup.js` 原始碼——v2.14 保留 legacy 自動化行為：容器啟動時若**無任何用戶**且設了 `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD`，自動建立 admin（roles: ["admin"]）
- **解决**：.env.local 寫入 INITIAL_ADMIN_*（隨機強密碼），compose npm 服務 env_file 注入後重啟；再以 /api/tokens 登入取 token、POST /api/nginx/proxy-hosts 建 db.local → nextjs:3000（Websockets 開、block_exploits 開）
- **验证**：curl -H 'Host: db.local' 經 8081 → /api/health、首頁、登入（auth_token）、安全響應頭全部通過
- **教训**：NPM 自動化部署走環境變數 bootstrap，不要繞過其自身 API 直寫 sqlite；注意該 legacy 程式會把初始密碼打進啟動日誌

## 2026-12-19 — 讀取/管理面開發的七個坑（T-008）
- **Prisma 7 無 `$on('query')` 事件**：N+1 驗證改 patch `pg.Client.prototype.query` 計數（pool.query 亦經此路徑）；db.ts 自建 pg.Pool 傳給 PrismaPg
- **Prisma 7 include 拆成兩條固定查詢**（主表 + 關聯表，JS 合併）——常數 2、非 N+1；N+1 斷言以「不隨欄位數成長」為準
- **跨型別 OR 篩選**（value_text/value_number/value_boolean 同查）會把字串塞進 Decimal 比較 → 依欄位 dataType 只查對應值列並做型別轉換
- **predicate 雙層嵌套**（`{ valueText: { valueText: { equals } } }`）→ buildValuePredicate 只回內層
- **Next 16 動態路徑 slug 名必須一致**：`[slug]` 與 `[id]` 同一層級會 crash（"different slug names for the same dynamic path"）→ API 統一 `[id]`
- **client component 不能 import auth.ts**：會把 Prisma/pg 鏈拉進瀏覽器 bundle → 登出改獨立 `'use server'` action 檔
- **cacheHandler build 期也載入**：builder 階段就要 COPY 該檔；ioredis lazyConnect 需先 `connect()`（與 health check 同坑）；`withTimeout` 的 timer 要 clearTimeout 否則累積在事件迴圈

## 2026-12-19 — pg 無 query 事件、Next build 型別檢查擋映像
- **现象**：pg Pool 只有 lifecycle 事件（connect/acquire/error/release/remove），沒有 query 事件；且 Next build 的型別檢查會因 TS 錯誤擋下整個映像（容器停在舊版，路由 404）
- **解决**：patch `Client.prototype.query`；每個 docker build 前先過 `tsc --noEmit`
- **教训**：映像建置失敗時容器會繼續跑舊映像——以 404 症狀呈現，先看 `docker compose logs`

## 2026-12-28 — 登入頁永遠顯示「邮箱或密码错误」：signIn 成功 redirect 被 catch 吞掉
- **现象**：新建立嘅 admin 帳號經 UI 登入必定跳到 /login?error=1；但直連 /api/auth/callback/credentials 同一組帳密 302 → / 並成功 set-cookie auth_token（帳號本身冇問題）
- **排查**：dev server log 見到 POST /login 後緊接 POST /login?error=1；定位 login/page.tsx inline server action 用 catch-all 包住 signIn——Auth.js v5 server 端 signIn 成功時係靠拋 NEXT_REDIRECT 執行 redirectTo，被 catch 吞咗之後改為 redirect /login?error=1，成功同失敗都變成「錯密碼」。T-005 時期 HTTP 測試只走 API 層，所以一直冇被發現
- **解决**：catch 內用 next-auth 導出嘅 AuthError 判斷——只有 AuthError（CredentialsSignin 等真實失敗）先 redirect ?error=1；其餘（NEXT_REDIRECT）rethrow 俾 Next 執行
- **验证**：npm run typecheck 0 錯；UI 登入成功進入首頁
- **教训**：Auth.js v5 server signIn 嘅 redirect 係控制流一部分，catch 必須 rethrow 非 AuthError（官方 pattern：`if (error instanceof AuthError) ... throw error`）；API 層測試通過不代表 UI server action 流程正常

## 2026-12-31 — 登入 TTL 由絕對 15 分鐘改滑動式 8 小時
- **原因**：單人使用下 15 分鐘絕對過期頻繁登出，權限變更即時性保證意義不大
- **改動**：auth.ts session.maxAge 900→28800、updateAge 86400→3600（每次活動續 1 小時、上限 8 小時）；docs/AUTH.md 同步
- **取捨**：角色變更最遲 1 小時內生效（updateAge 視窗）；已登入嘅舊 token 仍按舊 TTL 過期，重登後生效
- **驗證**：typecheck 0 錯
