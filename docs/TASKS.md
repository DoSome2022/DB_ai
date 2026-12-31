# Task 清单

规则：每个 task 唯一编号 T-xxx，状态 [ ] / [x]，完成后移入"已完成"并保留。

## 进行中

## 待办
- [ ] T-006 MongoDB 对话记录：**已延後（2026-12-17 決定）**——等 WhatsApp 對話功能開發時再啟動。啟動前必讀 `docs/CONVERSATION.md`、`docs/ARCHITECTURE.md` MongoDB 段、`docs/INFRA.md` MongoDB 段、harness MongoDB 條目（容器 + 副本集 rs0、messages/conversations 集合、对话写入不走 write_recovery_logs、禁止跨库事务）
- [ ] T-007 後續（條件性）：正式域名就緒後——NPM UI 加 SSL 憑證（Let's Encrypt、Force SSL + HTTP/2）、compose 埠改回 80/443（HTTP-01 需 80）、管理員密碼在 UI 改掉初始值

## 已完成
- [x] T-001 环境初始化：Node 22 / Postgres 容器 / Prisma 7.10.1 / .env.local
- [x] T-002 Schema 建立：9 表 + 初始遷移 + 自訂索引遷移（partial index、lower(email)）
- [x] T-003 恢复日志：writeWithRecovery（先記意圖再寫資料）、重放機制、冪等、冒煙測試 30/30
- [x] T-004 Schema 對齊新文檔：`json` data_type + `value_json`、移除 sessions 表、`user_id` FK（SET NULL）、索引宣告回 schema 防漂移；冒煙測試 35/35
- [x] T-007 Docker/NPM 主體：四容器 compose（proxy/internal 雙網路）、standalone Dockerfile（node:22-alpine 非 root + migrate 一次性服務）、安全響應頭、/api/health（Postgres/Redis 即時狀態，Redis 停機降級 200、Postgres 停機 503）、NPM 卷持久化；開發機埠 8081/8444（80 被他專案佔用）
- [x] T-005 用户系统：Auth.js v5（JWT、Cookie `auth_token`、TTL 15 分鐘、登入失敗不區分原因）、bcryptjs 哈希、requireRole 守衛、POST /api/field-values（401/403/200 全鏈路）、/login 頁、seed 首個 admin（環境變數）；HTTP 冒煙測試 12/12
- [x] T-029 資料處理 Harness：docs/DATA_HARNESS.md（一句話總覽/9 表模型/寫入鐵律 9 條+路徑速查/讀取鐵律/RAG/4 roles/provider/路由優先序/草稿流程/常數/驗證清單）；CLAUDE.md L1 註冊
- [x] T-028 同類型同名去重：extractAndWrite 寫入前一查攞該類型現有 name 值，組內 name 命中→整組跳過並回報「同類型已有同名數據」；同名唔同類型不受影響；/add 全重複時訊息「冇新加入」；實測：首加建、重複跳、異類型加、指令路徑一致
- [x] T-027 草稿確認流程：pending_creations 表（status pending/confirmed/dismissed、同名去重）；addFreeDataToDocument 檢查 key 對應類型（名/slug 全等）→ 冇就記草稿；前端 PendingPanel 彈窗（詳細列出項目 + 勾選 + 建立選中/全部略過）+ /api/ai/pending-creations（list/confirm/dismiss）；確認後建類型+name 欄位+樣本值實體（全行恢復路徑）；實測：國家已有唔入草稿、人名確認建立+實體、職位略過
- [x] T-026 文件自由數據：document_records 表（Json [{key,value}]、Cascade）、AI 解析自由欄位值（parse.ts，Zod 契約、值內。／．視為值一部分）、自然語言「文件 X 加入 欄位：值…」路由 + /doc data 指令、/doc view 同詳情頁顯示、AI 對話整合；實測用戶原句解析出 名字/國家/年紀 三對 + AI 答啱
- [x] T-025 自然語言文件建立：chat route 加 DOC_CREATE_INTENT（先於寫入意圖）→ extractDocTitle（「建立文件 X」/「建立一份叫X的文件」兩種句式）→ createDocument；清理誤建「沙菲治」實體、補建《沙菲治》文件
- [x] T-024 文件 UI：/docs 列表（文件卡 + 範圍摘要 + 關聯數）+ /docs/[id] 詳情（範圍 panel + 關聯數據可點入實體）+ 導航欄「文件」連結；EntityContext 加 id 支援連結
- [x] T-023 文件系統：documents/document_entities 表（migration、Cascade 關聯清）、執行器+registry 全走寫入恢復；/doc 指令（list/new/scope/add/view/remove，「|」分隔語法）；AI 對話整合（問句關鍵字命中文件 + 引用上下文實體嘅文件 → 題目+範圍+關聯數據組裝入上下文）；conversational prompt 教識講文件範圍；實測：建文件/歸納數據/AI 讀文件答啱、冇細節時明言範圍
- [x] T-022 類型分組：entity_types parentTypeId 自引用（SET NULL、migration + 手寫補 index）、/create 三 token（父類型+名+slug）建子類型、/move（移動/移回頂層/防自移）、/all 階層縮排顯示（一查無 N+1）；建立加菲沙共和國分組（kafesha）並掛入食物/歷史/人物/節日；實測全通過
- [x] T-021 /slug 指令：改類型 slug（/slug 書籍 books）或欄位 slug（/slug 書籍.名稱 title），行恢復路徑（beforeSnapshot）；schema 執行器 entity_types/field_definitions UPDATE 支持 slug；新 slug 格式驗證 + P2002 友好提示；實測：改名/還原/真撞名/壞格式全通過
- [x] T-020 聊天指令：/all（全數據總覽/可指定類型）、/create（建立類型 + 自動 name 欄位，行 schema 恢復路徑）、/add（第一 token 係已知類型名/slug 就強制指定，否則 AI 自動判斷；extractAndWrite 加 entityTypeSlug 強制參數）；清理 15 個重複水果測試實體（經正規刪除路徑）；Ollama 實測三指令全通
- [x] T-019 聊天寫入：/api/ai/chat 寫入意圖路由（regex 偵測「幫加入/新增/建立」→ extractAndWrite withRecovery actor=ai）；extractor 輸出強制 entities 陣列（format 結構約束防 AI 塞 flat fieldValues，多實體各建一 entity）；水果實體類型經恢復路徑建立；ai-chat.tsx 顯示寫入結果/跳過項；Ollama 實測「水果 橙，西瓜」建 2 實體
- [x] T-018 RAG 修復：搜尋覆蓋實體類型名/slug（term 反向包含、類型命中全量候選）、列表意圖直接過候選唔經 AI 揀（retriever 對列表問句會誤判空）、conversational 措辭（搵唔到 ≠ 平台冇資料）；Ollama 實測：問 customer 列出 7 個實體、問補習社照樣揀啱
- [x] T-017 RAG 串聯：chatWithEntities 自動檢索（無顯式 entityIds → 關鍵字候選 → retriever 揀 → assemble → 回答；檢索失敗降級當無資料）+ searchCandidateEntities CJK 二元組拆詞（成句問句可命中，無 jieba 依賴）；Ollama 實測：問名/問分自動搵到實體答啱、無相關明言冇
- [x] T-016 AI UI 接線：首頁 AI 助手（ai-chat.tsx 對話歷史 session state、POST /api/ai/chat）+ admin AI 維護建議（ai-maintain.tsx 產生建議/kind badge）；globals.css 加 ai-chat/ai-suggestions 星海風格 class；typecheck 0 錯
- [x] T-015 ai_jobs 隊列 + Redis 結果快取 + 輪詢：ai_jobs 表（migration + partial index idx_ai_jobs_status_retry）、submitAiJob（輸入指紋 sha256 冪等 + Redis 快取命中直返）、processPendingJobs（FOR UPDATE SKIP LOCKED、retry<3、成功寫回 Redis）、/api/ai/jobs（提交）+ /api/ai/jobs/[id]（輪詢，本人/admin）+ /api/ai-jobs/process（admin worker）；worker.ts 派發 4 條完整管線；實測提交→消費→冪等→快取全鏈路
- [x] T-014 maintainer 管線：buildMaintenanceSummary（實體/欄位值/重複 name/必填缺值/空值/failed 日誌統計，固定查詢批次處理）+ runMaintenance 建議 + /api/ai/maintain（admin）；只讀唔寫入（人工確認後經既有路徑執行）；Ollama 實測建議含字段命名/資料品質/日誌告警
- [x] T-013 conversational 對話管線：chatWithEntities（entityIds → getEntityValues + assemble 唯一入口組裝 → runConversational 組話）+ /api/ai/chat；entityIds 上限 10、雲掛回「系統忙碌」；Ollama 實測：問名/問分答啱，問上下文冇嘅資料明言冇（防幻覺）
- [x] T-012 retriever 檢索管線：searchCandidateEntities（value_text ILIKE + value_json string_contains、name 標籤、去重無 N+1）→ runRetriever 候選內揀 entity_id（防虛構）+ /api/ai/retrieve（登入即可用）；無候選唔 call AI；Ollama 實測補習社/茶餐廳都揀啱
- [x] T-011 extractor 寫入管線：extractAndWrite（schemaContext 送入 prompt 防欄位幻覺 → 依 DB schema 驗證 slug/值 → 每欄位 writeWithRecovery INSERT actor_type=ai）+ /api/ai/extract（admin/editor）；Ollama 實測建客戶實體 + select 非法選項攔截
- [x] T-010 AI provider 抽象 + role 接口：lib/ai（provider 接口 generate/chat/embed、ollama + openai-compatible 雙 provider、4 roles + router 降級 + assemble + worker）、env AI_* 配置；Ollama qwen3:8b 實測 retriever 揀實體 + conversational 防幻覺
- [x] T-009 全站 UI 換裝（星海 1 Protoss 風格）：globals.css 設計系統（切角面板/金按鈕/資料表/badge）+ 12 個 UI 檔換 class + Orbitron/Share_Tech_Mono（next/font 自託管）+ favicon.svg + site-header；只改樣式層，功能/API/邏輯零改動
- [x] T-008 讀取與管理面：讀取 API（實體欄位值無 N+1 / 列表 / 依值篩選 / 反向查找）、實體刪除（on_delete restrict/set_null/cascade 應用層執行 + 可重放）、Schema 管理 API（admin、全走寫入恢復）、恢復日誌管理 API（查看 + 觸發重放）、基本 UI（/、/types/[slug]、/entities/[id]、/admin）、Redis cacheHandler（共享快取、降級不拋錯）；冒煙測試 20/20







