// Resilient JSON-RPC Client (Browser + Node.js compatible)
// Includes concurrency throttling and exponential backoff on public RPC HTTP 429 / CU limits

import { PHAROS_ATLANTIC } from './constants.js';

export interface RpcClient {
  readonly url: string;
  call<T = unknown>(method: string, params?: unknown[]): Promise<T>;
}

/**
 * Redacts embedded API keys/tokens from RPC URLs before logging to console or CI.
 */
export function redactRpcUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.search) u.search = '?REDACTED';
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length > 0) {
      const last = parts[parts.length - 1];
      if (last.length >= 16) {
        parts[parts.length - 1] = 'REDACTED';
        u.pathname = '/' + parts.join('/');
      }
    }
    return u.toString().replace(/\/$/, '');
  } catch {
    return rawUrl;
  }
}

export interface PharosRpcOptions {
  timeoutMs?: number;
  maxRetries?: number;
  minIntervalMs?: number;
}

export class PharosRpcClient implements RpcClient {
  public readonly url: string;
  private reqId = 1;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly minIntervalMs: number;
  private queue: Promise<void> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(url: string = PHAROS_ATLANTIC.defaultRpcUrl, options: PharosRpcOptions = {}) {
    this.url = url;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 4;
    // Public Atlantic RPC enforces a tight per-second CU limit; pace calls gently by default
    const isPublic = url.includes('atlantic.dplabs-internal.com');
    this.minIntervalMs = options.minIntervalMs ?? (isPublic ? 140 : 0);
  }

  private async scheduleSlot(): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    const now = Date.now();
    const wait = this.lastRequestAt + this.minIntervalMs - now;
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    this.lastRequestAt = Date.now();
    release();
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    let attempt = 0;
    while (true) {
      await this.scheduleSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: this.reqId++,
            method,
            params,
          }),
          signal: controller.signal,
        });

        if (res.status === 429 && attempt < this.maxRetries) {
          attempt++;
          const backoffMs = 400 * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }

        if (!res.ok) {
          throw new Error(`RPC HTTP ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        }

        const json = (await res.json()) as {
          result?: T;
          error?: { code?: number; message?: string; data?: unknown };
        };

        if (json.error) {
          const isRateLimit =
            json.error.code === -32011 ||
            (json.error.message ?? '').toLowerCase().includes('cu limit') ||
            (json.error.message ?? '').toLowerCase().includes('rate limit');

          if (isRateLimit && attempt < this.maxRetries) {
            attempt++;
            const backoffMs = 400 * Math.pow(2, attempt - 1);
            await new Promise((r) => setTimeout(r, backoffMs));
            continue;
          }

          const dataStr = json.error.data ? ` (${String(json.error.data)})` : '';
          throw new Error(
            `RPC ${method} error [${json.error.code ?? 'ERR'}]: ${json.error.message ?? 'Unknown'}${dataStr}`
          );
        }

        return json.result as T;
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

// Multi-Endpoint Failover RPC Client (ZAN -> Alchemy -> Public Atlantic)
export class MultiRpcClient implements RpcClient {
  public readonly url: string;
  private readonly clients: RpcClient[];
  private activeIndex = 0;

  constructor(clientsOrUrls: Array<string | RpcClient>) {
    if (clientsOrUrls.length === 0) {
      throw new Error('MultiRpcClient requires at least one RPC endpoint.');
    }
    this.clients = clientsOrUrls.map((c) => (typeof c === 'string' ? new PharosRpcClient(c) : c));
    this.url = this.clients[0].url;
  }

  getActiveUrl(): string {
    return this.clients[this.activeIndex].url;
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    let lastError: unknown;
    for (let i = 0; i < this.clients.length; i++) {
      const idx = (this.activeIndex + i) % this.clients.length;
      try {
        const result = await this.clients[idx].call<T>(method, params);
        this.activeIndex = idx;
        return result;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}

// EIP-1193 / viem Transport Adapter (zero extra dependencies)
export interface Eip1193ProviderLike {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export function fromEip1193Provider(
  provider: Eip1193ProviderLike,
  label = 'eip1193://provider'
): RpcClient {
  return {
    url: label,
    async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
      return (await provider.request({ method, params })) as T;
    },
  };
}

