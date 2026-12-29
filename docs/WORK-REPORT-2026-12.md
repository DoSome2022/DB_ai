# 工作報告 — 2026-12-28 晚 ~ 12-29

> 報告日期：2026-12-29
> 分支：main（未 commit，全部喺工作目錄）
> 狀態：✅ 本機 Ollama qwen3:8b 全鏈路實測通過；typecheck 0 錯

---

## 一、本次工作摘要

本輪主題：**全站 UI 換裝（星海 1 Protoss 藍金）＋ AI 集成全線落地（docs/AI.md 設計 → T-010~T-016 完整實現）**。

### A. 12-28 晚：基礎修復 + UI 換裝（T-009）

| 項目 | 內容 |
| --- | --- |
| 登入頁 bug 修復 | Auth.js v5 server `signIn` 成功時拋 NEXT_REDIRECT，被 catch-all 吞咗 → 任何登入都顯示「邮箱或密码错误」。改為只捕獲 `AuthError`、其餘 rethrow（見 docs/DEBUG_LOG.md） |
| cacheHandler dev 修復 | Next 16 dev 模式唔會複製自訂 cache handler 入 `.next/dev` → 成個 app 500。`next.config.js` 改為 production-only 生效 |
| admin 帳號 | 建立 `admin@admin.com`（admin 角色，bcrypt 12 rounds） |
| **T-009 星海 1 UI 換裝** | `globals.css` 設計系統（Protoss 藍金色板、切角面板/斜角邊、金色按鈕、資料表、badge、Orbitron + Share_Tech_Mono 自託管字體）+ 12 個 UI 檔換 class + site-header + favicon.svg；只改樣式層 |

### B. 12-29：AI 集成（T-010 ~ T-016，docs/AI.md 完整落地）

| Task | 內容 | 關鍵點 |
| --- | --- | --- |
| T-010 | Provider 抽象 | `lib/ai/`：provider 接口（generate 結構化 / chat / embed）、Ollama + openai-compatible 雙 provider（Zod 結構化輸出、超時、AiProviderError）、4 個 role 模組、router（conversational 雲優先 fallback 本地）、assemble（唯一組裝入口）、worker |
| T-011 | extractor 寫入管線 | schemaContext（實體類型 + 欄位 slug）送入 prompt 防欄位幻覺 → 意圖經 DB schema 驗證 → 每欄位 `writeWithRecovery` INSERT（`actor_type='ai'`）；`ACTOR_TYPES` 加 `'ai'`；`/api/ai/extract`（admin/editor） |
| T-012 | retriever 檢索管線 | 全域關鍵字候選（value_text ILIKE + value_json string_contains、name 標籤、去重無 N+1）→ AI 候選內揀 entity_id（候選外強制過濾防幻覺）；無候選唔 call AI；`/api/ai/retrieve` |
| T-013 | conversational 對話管線 | 後台 `getEntityValues` + assemble 唯一入口組裝 → AI 只組話（零 DB/寫入/檢索）；雲掛回「系統忙碌」；`/api/ai/chat` |
| T-014 | maintainer 批次建議 | 全庫統計摘要（實體/欄位值/重複 name/必填缺值/空值/failed 日誌）→ 本地 AI 建議；只讀唔寫入；`/api/ai/maintain`（admin） |
| T-015 | ai_jobs 隊列閉環 | `ai_jobs` 表（2 個 migration：建表 + partial index `idx_ai_jobs_status_retry`）、submitAiJob（sha256 輸入指紋冪等、Redis 快取命中直返、P2002 競態兜底）、processPendingJobs（`FOR UPDATE SKIP LOCKED`、retry<3、結果寫回 Redis best-effort）、3 條 API（提交/狀態輪詢/worker 消費）；Redis 只做結果快取（≤2s 超時降級） |
| T-016 | AI UI 接線 | 首頁「AI 助手」對話面板（歷史只存 session state，無狀態硬約束）+ admin「AI 維護建議」面板；星海風格 class |

### C. 文檔體系更新（跟項目閱讀協議）

- `docs/AI.md` 新 L1 文檔；CLAUDE.md L1 索引補 AI 行（補回遺漏）
- SCHEMA.md 第 8 節 ai_jobs、RECOVERY_LOG actor_type 'ai'、constants ACTOR_TYPES
- READING_STATE 兩個 session 行；TASKS T-009~T-016 全部標完成；PROGRESS 更新

---

## 二、實測記錄（全部真 Ollama qwen3:8b，非 mock）

| 測試 | 結果 |
| --- | --- |
| retriever 揀實體（補習社/茶餐廳） | ✅ 揀啱，confidence 1 |
| extractor 寫入（「觀塘茶餐廳，評分 90」） | ✅ name → text 列、score=90 → number 列 |
| extractor select 非法選項（premium） | ✅ validateValue 攔截 → skippedFields |
| conversational 問有嘅資料 | ✅ 答啱（名稱/分數） |
| conversational 問冇嘅資料 | ✅ 明言「後台資料無提供」（防幻覺） |
| maintainer 批次建議 | ✅ 捉到字段命名模糊 + 5 筆 failed 日誌告警 |
| ai_jobs 全鏈路 | ✅ 提交 → 重複提交同 job → 消費 succeeded → 第三次快取命中 → 表內只有 1 行（冪等） |
| 恢復日誌 actor_type | ✅ `ai`、userId 繼承觸發用戶 |

---

## 三、狀態與風險 ⚠️

1. **未 commit**：全部改動喺工作目錄（git status：26 改 + 19 新），分支 main、遠端落後 1 commit（T-008 之後嘅工作全部未入庫）
2. **dev DB 測試數據**：2 個測試客戶實體（陽光補習社/觀塘茶餐廳）、5 筆 failed 恢復日誌（verify 腳本殘留）、1 行 ai_jobs —— 上線前要清
3. **雲端 provider 未實測**：openai-compatible 只有代碼 + typecheck，冇真實 API key 試過（`AI_PROVIDER_CLOUD` 未設時 conversational 自動 fallback 本地）
4. **SSE 未做**：T-015 按設計行階段一（輪詢）；SSE/獨立 worker 容器（階段二）未開始
5. **RAG 串聯未做**：`/api/ai/chat` 暫時唔會自動檢索實體（entityIds 要由前端/外系統傳入）；「問問題 → retriever 搵實體 → assemble → 回答」串聯係下一步
6. `AGENTS.md` 係 next dev 生成嘅 untracked 檔（升級指引），commit 前決定去留

## 四、建議下一步

1. Commit（分批：UI 換裝 / AI provider+roles / AI 管線+隊列 / 文檔）
2. RAG 串聯：chat 自動走 retriever
3. T-006 WhatsApp/MongoDB 對話（啟動前讀 CONVERSATION.md）
4. 階段二：獨立 worker 容器 + SSE
5. 部署前：清 dev 測試數據、雲端 provider 實測、CSP 由 Report-Only 轉 enforce
