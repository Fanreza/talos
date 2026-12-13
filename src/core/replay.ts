// Fail-Closed Offline Replay & Recording RPC Client
// Enables byte-exact offline reproduction with zero live network access

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { RpcClient } from './rpc.js';

export type ReplayMode = 'record' | 'replay';

export class CachingRpcClient implements RpcClient {
  public readonly url: string;
  private readonly inner?: RpcClient;
  private readonly cacheDir: string;
  private readonly mode: ReplayMode;
  private hits = 0;

  constructor(options: {
    cacheDir: string;
    mode: ReplayMode;
    inner?: RpcClient;
  }) {
    this.cacheDir = options.cacheDir;
    this.mode = options.mode;
    this.inner = options.inner;
    this.url = options.inner?.url ?? `replay://${options.cacheDir}`;
    if (this.mode === 'record') {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  getHitCount(): number {
    return this.hits;
  }

  private keyFor(method: string, params: unknown[]): string {
    const raw = JSON.stringify({ method, params });
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const key = this.keyFor(method, params);
    const file = path.join(this.cacheDir, `${method}_${key}.json`);

    if (this.mode === 'replay') {
      if (!fs.existsSync(file)) {
        throw new Error(
          `REPLAY_CACHE_MISS (fail-closed): no cached entry for ${method} (${key}) in ${this.cacheDir}`
        );
      }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { result: T };
      this.hits++;
      return parsed.result;
    }

    if (!this.inner) {
      throw new Error('CachingRpcClient in record mode requires an inner RpcClient.');
    }

    const result = await this.inner.call<T>(method, params);
    fs.writeFileSync(
      file,
      JSON.stringify({ method, params, result }, null, 2),
      'utf8'
    );
    return result;
  }
}
