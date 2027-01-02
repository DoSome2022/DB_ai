import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// 保密性（T-037，docs/AI.md 保密性章節）：
//   入口側（送收費 AI 前）：PII 遮罩（規則優先 + 本地 Ollama 補漏）→
//     placeholder 記憶體映射（TTL、唔落庫唔入 Redis）；只送最小文本
//   出口側（回客戶端前）：輸出過濾（placeholder 未還原 / 殘留 PII 警告）
// 本地 AI（資料唔離開）唔遮罩；收費 AI 前必須遮罩（硬約束）。

export const PLACEHOLDER_TTL_MS = 10 * 60 * 1000; // 10 分鐘

/** placeholder ↔ 原文（記憶體 only；禁止落庫/寫 log） */
const registry = new Map<string, { value: string; expiresAt: number }>();

function register(value: string): string {
  const token = `[pii-${randomUUID().slice(0, 8)}]`;
  registry.set(token, { value, expiresAt: Date.now() + PLACEHOLDER_TTL_MS });
  return token;
}

/** TTL 清理（每次遮罩時順手清過期項） */
function sweep(): void {
  const now = Date.now();
  for (const [k, v] of registry) {
    if (v.expiresAt < now) registry.delete(k);
  }
}

export function unmask(text: string): string {
  let out = text;
  for (const [token, v] of registry) {
    if (v.expiresAt > Date.now()) out = out.split(token).join(v.value);
  }
  return out;
}

// —— 規則層 PII patterns ——
const PHONE_PATTERNS = [
  /(?<!\d)(?:852|853|86)?[ -]?\d{8}(?!\d)/g, // 8 位電話（可帶區號）
  /(?<!\d)(?:\+?(?:852|853|886|86)[ -]?)?(?:\d[ -]?){8,11}(?!\d)/g,
];
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const HKID_PATTERN = /(?<![A-Z0-9])[A-Z]{1,2}\d{6}\([0-9A]\)(?![A-Z0-9])/g;
const ADDRESS_PATTERN =
  /[一-鿿]{2,20}(?:路|街|道|巷|里|村|邨|坊)\d{0,4}號(?:\d{0,3}樓|地下|閣樓)?/g;

/** 規則層 PII 遮罩（電話/email/證件/地址 → placeholder，映射入記憶體） */
export function maskPii(text: string): { masked: string; count: number } {
  sweep();
  let out = text;
  let count = 0;
  const replaceAll = (pattern: RegExp) => {
    out = out.replace(pattern, (match) => {
      count += 1;
      return register(match);
    });
  };
  for (const p of PHONE_PATTERNS) replaceAll(p);
  replaceAll(EMAIL_PATTERN);
  replaceAll(HKID_PATTERN);
  replaceAll(ADDRESS_PATTERN);
  return { masked: out, count };
}

/** 本地 Ollama 補漏：搵規則層漏咗嘅 PII（收費 AI 前最後一道） */
export async function maskPiiWithAi(text: string): Promise<{ masked: string; found: number }> {
  const baseUrl = process.env.OLLAMA_BASE_URL;
  const model = process.env.OLLAMA_MODEL;
  if (!baseUrl || !model) return { masked: text, found: 0 };
  const schema = z.object({
    pii: z.array(z.object({ text: z.string(), kind: z.string() })).max(20).default([]),
  });
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt:
          '搵出下面文字殘餘嘅個人資料（電話/email/證件/地址/全名），輸出 JSON {pii:[{text,kind}]}；冇就空陣列。\n\n' + text,
        stream: false,
        format: schema.toJSONSchema(),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { masked: text, found: 0 };
    const body = (await res.json()) as { response?: string };
    const parsed = schema.safeParse(JSON.parse(body.response ?? '{}'));
    if (!parsed.success) return { masked: text, found: 0 };
    let out = text;
    let found = 0;
    for (const item of parsed.data.pii) {
      if (item.text.length < 3) continue;
      // 跳過已係 placeholder 嘅 token（AI 可能將 placeholder 當成 PII 再包一層）
      if (item.text.includes('pii-')) continue;
      if (out.includes(item.text)) {
        out = out.split(item.text).join(register(item.text));
        found += 1;
      }
    }
    return { masked: out, found };
  } catch {
    return { masked: text, found: 0 }; // 補漏失敗 → 唔阻斷（規則層已做）
  }
}

/** 入口統一：送 provider 前。local（唔離開機器）唔遮；cloud 必須遮（規則+AI 補漏） */
export async function prepareForProvider(text: string, kind: 'local' | 'cloud'): Promise<string> {
  if (kind === 'local') return text;
  const rule = maskPii(text);
  const ai = await maskPiiWithAi(rule.masked);
  return ai.masked;
}

/** 出口過濾：回覆前掃描（placeholder 未還原 → 還原；殘留 PII pattern → 警告） */
export function filterSensitiveOutput(reply: string): { reply: string; warnings: string[] } {
  const warnings: string[] = [];
  let out = unmask(reply);
  if (/\[pii-[0-9a-f]{8}\]/.test(out)) {
    warnings.push('placeholder 未完全還原');
  }
  const probe = maskPii(out);
  if (probe.count > 0) {
    warnings.push(`回覆疑似含 PII（${probe.count} 處）——建議檢查出口白名單`);
  }
  return { reply: out, warnings };
}
