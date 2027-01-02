import { recordAudit } from './audit';

// 可觀測性（T-042，docs/INFRA.md）：關鍵事件統一記錄——
//   結構化 console（dev 可見）+ 審計（audit_logs，admin 可查）。
// 停機/降級告警由 T-043 接（全域停機 flag + /maintenance）。

export type EventType =
  | 'ai.degraded' // AI 降級運行
  | 'ai.outage' // AI 停機
  | 'wa.webhook_invalid_signature' // Webhook 壞簽名
  | 'wa.send_failed' // 回覆發送失敗
  | 'media.oss_failed' // OSS 上傳失敗
  | 'queue.consume_failed'; // 隊列消費失敗

export interface EventDetail {
  [key: string]: unknown;
}

/** 記錄關鍵事件：console 結構化 + audit（fail 唔阻斷） */
export function recordEvent(type: EventType, detail: EventDetail = {}): void {
  console.warn(`[obs] ${type}`, JSON.stringify(detail));
  void recordAudit({
    actorType: 'system',
    action: `event.${type}`,
    detail: { event: type, ...detail },
  }).catch(() => {});
}
