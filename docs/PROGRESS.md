# 项目进度

## 当前阶段
- [x] Schema 對齊新文檔 — 完成（2026-12-17）

## 里程碑
| 阶段 | 状态 | 开始 | 完成 | 备注 |
|---|---|---|---|---|
| 环境初始化 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | Node 22、Postgres 容器（127.0.0.1:5436）、Prisma 7.10.1 |
| Schema 建立 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | 9 表（含 value_json）、無 sessions、user_id FK；3 個遷移 |
| 用户系统 | ✅ 已完成 | 2026-12-18 | 2026-12-18 | Auth.js v5 JWT（auth_token、TTL 15 分鐘）、守衛、寫入 API、seed；HTTP 測試 12/12 |
| 恢复日志 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | withRecovery + 重放 + 冪等，冒煙測試 35/35 |
| MongoDB 对话记录 | ⏸ 已延後 | | | 等 WhatsApp 對話功能開發時啟動（見 TASKS.md T-006） |
| Docker/NPM | ✅ 已完成 | 2026-12-17 | 2026-12-18 | 四容器 healthy；NPM Proxy Host（db.local→nextjs:3000）已設並全鏈路驗證；SSL 待正式域名 |
| 讀取與管理面 | ✅ 已完成 | 2026-12-19 | 2026-12-19 | 讀取/刪除/Schema 管理/恢復日誌 API + 基本 UI + Redis cacheHandler |
| 全站 UI 換裝 | ✅ 已完成 | 2026-12-28 | 2026-12-28 | 星海 1 Protoss 藍金主題：globals.css 設計系統 + 12 UI 檔 + 字體 + favicon（T-009） |

## 最近更新
- 2026-12-31：T-029 完成——資料處理 Harness（docs/DATA_HARNESS.md）：精準整合全項目資料處理方式（模型/寫入讀取鐵律/執行器路徑/AI 規則/路由優先序/草稿流程/驗證清單），AI 自我學習用；CLAUDE.md L1 索引註冊
- 2026-12-31：T-028 完成——同類型同名去重：加入數據前檢查同類型 name 值（一次查詢 Set），重複整組跳過並回報；同名唔同類型照加（例：水果橙已存在跳過、藝術品橙照建）；/add 全重複時友好訊息；測試數據已清
- 2026-12-31：T-027 完成——草稿確認流程（你要嘅流程）：自由數據 key 先檢查 DB（有對應類型就用）；冇 → pending_creations 草稿 → 文件數據加入後，AI 助手彈窗詳細列出待建項目（名+樣本值）→ 用戶勾選確認（建立類型+自動 name 欄位+樣本值實體，行恢復路徑）或略過；同名草稿去重
- 2026-12-31：T-026 完成——文件自由數據：document_records（Json 欄位值對、Cascade）；AI 解析任意「欄位：值」（唔對應系統類型）；自然語言「文件X加入…」+ /doc data 指令；/doc view、/docs/[id] 詳情頁、AI 對話全部整合顯示
- 2026-12-31：T-025 完成——自然語言文件建立：「建立文件 X」優先路由去 createDocument（唔再落 extractor 誤寫數據）；支援「建立一份叫X的文件」倒裝句式；清理誤建實體、補建《沙菲治》文件
- 2026-12-31：T-024 完成——文件 UI：導航欄「文件」→ /docs 列表（星海卡片：題目 + 範圍摘要 + 關聯數）→ /docs/[id] 詳情（範圍 + 關聯數據連結實體頁）；登入即可用
- 2026-12-31：T-023 完成——文件系統：為主題立題目+範圍、歸納實體數據（document_entities，entity_id 字串應用層一致）；/doc 指令族（list/new/scope/add/view/remove）；AI 對話整合：問句關鍵字命中或引用上下文實體嘅文件會組裝入 conversational 上下文（題目+範圍+關聯數據）；AI 識講文件範圍、冇細節時明言
- 2026-12-31：T-022 完成——類型分組：entity_types 加 parent_type_id 自引用（SET NULL）；/create 支持三 token（父類型 名 slug）；新 /move 指令（移動到分組下 / 移回頂層 / 防自移）；/all 階層縮排顯示；已建立「加菲沙共和國」（kafesha）分組並掛入 食物/歷史/人物/節日
- 2026-12-31：T-021 完成——/slug 指令：改數據類型 slug 或欄位 slug（type.field 語法），行 schema 恢復路徑；執行器 UPDATE 支持 slug；格式驗證（小寫英數-）+ 撞名 P2002 友好提示；實測全通過
- 2026-12-31：T-020 完成——聊天指令系統：/all（總覽，每類型實體名列表，完全唔經 AI）、/create <名> [slug]（建立類型 + 自動必填 name 欄位，行恢復路徑）、/add [類型] <數據>（已知類型名/slug 強制指定，否則 extractor 自動判斷）；清理 15 個重複水果測試實體；前端 422 顯示結構化原因；實測三指令全通
- 2026-12-31：T-019 完成——聊天寫入：/api/ai/chat 偵測寫入意圖（確定性 regex）→ extractor 管線（withRecovery、actor=ai）；extractor 輸出 schema 強制 entities 陣列（Ollama format 結構約束，解決「水果 橙，西瓜」被塞成單 entity 覆寫嘅問題，兩個水果各自建立實體）；水果實體類型經 schema 恢復路徑建立；前端顯示寫入結果同跳過項
- 2026-12-31：T-018 完成——RAG 修復：實體類型名/slug 命中（「customer 有咩」→ 全類型候選，term 反向包含 JS 判斷）+ 列表意圖直接回全部候選（唔經 AI 揀，retriever 對列表問句會誤判為空）+ conversational 措辭修正（「搵唔到相關資料」≠「平台冇資料」）；實測：問 customer 列出 7 實體、find 型問句不受影響
- 2026-12-30：T-017 完成——RAG 串聯：AI 助手問句自動走檢索（chatWithEntities 無顯式 entityIds 時：CJK 二元組拆詞候選搜尋 → retriever 揀實體 → assemble 組裝 → conversational 回答；檢索失敗降級唔影響對話）；本機 Ollama 實測：問名/問分自動命中實體答啱、無相關實體明言無資料（防幻覺保持）
- 2026-12-29：T-016 完成——AI UI 接線：首頁「AI 助手」對話面板（conversational 管線，對話歷史只存 session state 符合無狀態硬約束）、admin「AI 維護建議」面板（maintainer 管線，建議只讀）；兩塊都係 client component + 星海風格（ai-chat/ai-suggestions class）
- 2026-12-29：T-015 完成——AI 隊列閉環：ai_jobs 表（冪等鍵唯一 + 狀態機 + partial index 掃描路徑）、submitAiJob（sha256 輸入指紋、Redis 快取命中直返、P2002 競態兜底）、processPendingJobs（raw SQL FOR UPDATE SKIP LOCKED 搶 pending/failed、retry<3、成功結果寫回 Redis best-effort）、三條 API（提交/狀態輪詢本人或 admin/worker 消費 admin）、worker.ts 統一派發 4 條 role 完整管線；實測：提交→重複提交同 job→消費 succeeded→第三次快取命中→ai_jobs 只有 1 行（冪等生效）。**AI 線 T-010~T-015 全部完成**
- 2026-12-29：T-014 完成——maintainer 批次建議：全庫統計摘要（實體/欄位值/疑似重複 name/必填欄位缺值/空文字值/failed 恢復日誌，固定查詢批次處理）→ 本地 AI 產出管理建議；/api/ai/maintain admin only；只讀唔寫入（執行由人工確認後經既有 admin 路徑）；本機 Ollama 實測：捉到字段命名模糊 + 5 筆 failed 日誌告警
- 2026-12-29：T-013 完成——conversational 對話管線：後台讀取 + assemble.ts 唯一入口組裝（entityIds 上限 10、空值格式化）→ AI 只接收組裝結果組話（冇 DB/寫入/檢索）；收費雲掛回「系統忙碌」；本機 Ollama 實測：問有嘅資料答啱、問冇嘅資料明言「後台資料無提供」（防幻覺硬約束達標）
- 2026-12-29：T-012 完成——retriever 檢索管線：全域關鍵字候選（value_text 不分大小寫 + value_json string_contains、每實體去重、name 欄位優先做標籤、固定兩查無 N+1）→ AI 喺候選內挑選 entity_id（候選外 id 強制過濾，防幻覺）；/api/ai/retrieve 只讀入口；無候選時唔 call AI 直接空結果；本機 Ollama 實測揀啱實體
- 2026-12-29：T-011 完成——extractor 寫入管線：schemaContext（實體類型+欄位 slug）送入 prompt、意圖經 DB schema 驗證（slug 歸屬 + validateValue 依 dataType 校驗，失敗欄位記 skipped 唔丟失）、每欄位 writeWithRecovery INSERT（actor_type=ai、userId 繼承觸發用戶）、/api/ai/extract 入口（admin/editor，AI 掛回 503）；本機 Ollama 實測：建客戶實體（name/score 寫啱型別列）、select 非法選項被攔截
- 2026-12-29：T-010 完成——AI provider 抽象（docs/AI.md）：provider 接口（generate 結構化/chat/embed）、Ollama + openai-compatible 雙 provider（Zod 結構化輸出、超時、錯誤封裝）、4 個 role 模組（extractor/retriever/conversational/maintainer，含 prompt + Zod 契約 + run 骨架）、router（role→provider、conversational 雲優先 fallback 本地）、assemble（唯一組裝入口）、worker（兩階段共用消費邏輯）、.env.local AI_* 配置；本機 Ollama qwen3:8b 實測通過（retriever 揀實體 + conversational 無資料不幻覺）
- 2026-12-28：T-009 完成——全站 UI 換裝（星海 1 Protoss 藍金風格）：globals.css 設計系統（切角面板/斜角邊/金色按鈕/資料表/badge）、Orbitron + Share_Tech_Mono（next/font 自託管）、favicon.svg、共用 site-header；只改樣式層，typecheck 0 錯、smoke 全 200
- 2026-12-19：T-008 完成——讀取 API（無 N+1）、實體刪除 on_delete 三行為、Schema 管理與恢復日誌管理 API（全走寫入恢復）、基本 UI、Redis cacheHandler；三套冒煙測試全綠（36/36 + 12/12 + 20/20）
- 2026-12-18：T-005 用户系统完成——Auth.js v5（JWT 策略、Cookie auth_token、TTL 15 分鐘、登入失敗不區分原因）、requireRole 守衛、POST /api/field-values（未登入 401/viewer 403/admin+editor 200）、/login 頁、seed 首個 admin；HTTP 冒煙測試 12/12
- 2026-12-17：T-007 Docker/NPM 主體完成——Next.js 16 App Router 骨架、standalone 映像（非 root）、四容器 compose（proxy/internal 雙網路）、/api/health（Postgres/Redis 狀態、Redis 停機降級 200）、安全響應頭；開發機 NPM 埠 8081/8444（80 被他專案佔用）
- 2026-12-17：Schema 對齊新文檔完成——`json` data_type（value_json + config.schema 校驗）、移除 sessions 表、user_id FK（SET NULL）、索引宣告回 schema 防漂移；冒煙測試 35/35
- 2026-12-17：總綱與 L1 文檔全面更新（新增 json data_type、MongoDB 对话记录、无状态 JWT/不建 sessions 表）
- 2026-12-17：完成 Prisma schema 與寫入恢復機制初版，冒煙測試 30/30 通過，git 初始提交
