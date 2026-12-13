// Webhook Alert Dispatcher (Discord / Slack / Telegram / Generic HMAC-SHA256)
// + Structured Audit Logs & OpenTelemetry-Compatible Trace Span Exporter

import crypto from 'node:crypto';
import type { FeeAttributionReport, PreflightDecision, RouteResult } from './types.js';
import type { WatchdogAlert } from './watchdog.js';

export type WebhookAlertInput = Pick<WatchdogAlert, 'severity' | 'sponsor' | 'message' | 'timestamp'> & {
  code: string;
};

export type WebhookTargetKind = 'generic' | 'discord' | 'slack' | 'telegram';

export interface WebhookSinkConfig {
  url: string;
  kind?: WebhookTargetKind;
  /** Optional HMAC-SHA256 secret sent in X-Talos-Signature header for generic webhooks. */
  hmacSecret?: string;
  /** Required only when kind === 'telegram'. */
  telegramChatId?: string;
  /** Minimum ms between identical alert codes to prevent alert storms (default 60_000). */
  cooldownMs?: number;
  /** Optional fetch implementation override (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

export interface WebhookDispatchResult {
  sent: boolean;
  suppressedByCooldown: boolean;
  status?: number;
  signature?: string;
  payload: Record<string, unknown>;
}

export function formatWebhookPayload(
  alert: WebhookAlertInput,
  kind: WebhookTargetKind = 'generic',
  telegramChatId?: string
): Record<string, unknown> {
  const headline = `[talos:${alert.severity}] ${alert.code} (${alert.sponsor})`;
  if (kind === 'discord') {
    const color = alert.severity === 'CRITICAL' ? 0xff5a52 : alert.severity === 'WARN' ? 0xf59e0b : 0xa3f7bf;
    return {
      embeds: [
        {
          title: headline,
          description: alert.message,
          color,
          timestamp: alert.timestamp,
          fields: [
            { name: 'Sponsor', value: `\`${alert.sponsor}\``, inline: true },
            { name: 'Severity', value: alert.severity, inline: true },
          ],
        },
      ],
    };
  }
  if (kind === 'slack') {
    return {
      text: `${headline}\n${alert.message}`,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: headline } },
        { type: 'section', text: { type: 'mrkdwn', text: alert.message } },
      ],
    };
  }
  if (kind === 'telegram') {
    return {
      chat_id: telegramChatId ?? '',
      text: `${headline}\n${alert.message}`,
      disable_web_page_preview: true,
    };
  }
  return {
    source: 'talos',
    severity: alert.severity,
    code: alert.code,
    sponsor: alert.sponsor,
    message: alert.message,
    timestamp: alert.timestamp,
  };
}

export function signWebhookBody(bodyJson: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(bodyJson, 'utf8').digest('hex');
}

export class WebhookAlertSink {
  private readonly lastSentAt = new Map<string, number>();

  constructor(private readonly config: WebhookSinkConfig) {}

  async send(alert: WebhookAlertInput, nowMs: number = Date.now()): Promise<WebhookDispatchResult> {
    const cooldownMs = this.config.cooldownMs ?? 60_000;
    const dedupKey = `${alert.sponsor.toLowerCase()}:${alert.code}`;
    const prev = this.lastSentAt.get(dedupKey);
    const kind = this.config.kind ?? 'generic';
    const payload = formatWebhookPayload(alert, kind, this.config.telegramChatId);

    if (prev !== undefined && nowMs - prev < cooldownMs) {
      return { sent: false, suppressedByCooldown: true, payload };
    }

    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'talos-webhook/1.5.0',
    };
    let signature: string | undefined;
    if (this.config.hmacSecret) {
      signature = signWebhookBody(body, this.config.hmacSecret);
      headers['X-Talos-Signature'] = signature;
    }

    const doFetch = this.config.fetchFn ?? fetch;
    const resp = await doFetch(this.config.url, {
      method: 'POST',
      headers,
      body,
    });

    if (resp.ok) {
      this.lastSentAt.set(dedupKey, nowMs);
    }
    return {
      sent: resp.ok,
      suppressedByCooldown: false,
      status: resp.status,
      signature,
      payload,
    };
  }
}

export interface OtelSpanRecord {
  traceId: string;
  spanId: string;
  name: string;
  kind: 'CLIENT' | 'INTERNAL';
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  status: { code: 'OK' | 'ERROR'; message?: string };
  attributes: Record<string, string | number | boolean>;
}

export function formatOtelSpan(params: {
  name: string;
  startTimeMs: number;
  endTimeMs?: number;
  ok: boolean;
  errorMessage?: string;
  attributes: Record<string, string | number | boolean>;
  traceId?: string;
}): OtelSpanRecord {
  const endMs = params.endTimeMs ?? Date.now();
  return {
    traceId: params.traceId ?? crypto.randomBytes(16).toString('hex'),
    spanId: crypto.randomBytes(8).toString('hex'),
    name: params.name,
    kind: 'CLIENT',
    startTimeUnixNano: (BigInt(Math.floor(params.startTimeMs)) * 1_000_000n).toString(),
    endTimeUnixNano: (BigInt(Math.floor(endMs)) * 1_000_000n).toString(),
    status: params.ok
      ? { code: 'OK' }
      : { code: 'ERROR', message: params.errorMessage ?? 'operation_failed' },
    attributes: params.attributes,
  };
}

export function formatStructuredLog(
  event: 'preflight' | 'route' | 'diagnose',
  data: PreflightDecision | RouteResult | FeeAttributionReport
): string {
  const base = {
    ts: new Date().toISOString(),
    service: 'talos',
    event,
  };
  if (event === 'preflight') {
    const d = data as PreflightDecision;
    return JSON.stringify({
      ...base,
      level: d.approved ? 'info' : 'warn',
      approved: d.approved,
      stage: d.stage,
      code: d.code,
      savedQuotaBurn: d.savedQuotaBurn,
      gasLimit: d.gasPlan?.gasLimit.toString(),
      maxFeePerGas: d.gasPlan?.maxFeePerGas.toString(),
    });
  }
  if (event === 'route') {
    const r = data as RouteResult;
    return JSON.stringify({
      ...base,
      level: r.routed ? (r.failedOver ? 'warn' : 'info') : 'error',
      routed: r.routed,
      failedOver: r.failedOver,
      selectedSponsor: r.selected?.address,
      selectedLabel: r.selected?.label,
      attempts: r.attempts.length,
    });
  }
  const f = data as FeeAttributionReport;
  return JSON.stringify({
    ...base,
    level: f.classification === 'SPONSORED_SUCCESS' ? 'info' : 'warn',
    txHash: f.txHash,
    classification: f.classification,
    blockNumber: f.blockNumber,
    gasUsed: f.gasUsed.toString(),
    senderBalanceDeltaWei: f.senderBalanceDeltaWei.toString(),
    phantomQuotaBurnWei: f.phantomQuotaBurnWei.toString(),
  });
}
