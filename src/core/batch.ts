// Managed Batch Gasless Executor (Nonce Queue + Multi-Sponsor Failover + Circuit Breaker + Ledger)

import { ethers } from 'ethers';
import { GaslessCircuitBreaker } from './circuitBreaker.js';
import { signSponsoredTransaction } from './codec.js';
import { PHAROS_ATLANTIC } from './constants.js';
import { SponsoredNonceManager } from './lifecycle.js';
import { SponsorShieldPreflight } from './preflight.js';
import { MultiSponsorRouter } from './router.js';
import type { RpcClient } from './rpc.js';
import type { RouteResult, SponsorCandidate } from './types.js';

export interface BatchTxItem {
  id?: string;
  to: string;
  data?: string;
  value?: bigint;
  payerData?: string;
}

export interface BatchItemResult {
  index: number;
  id: string;
  status: 'SIGNED_DRY_RUN' | 'BROADCASTED' | 'BLOCKED_PREFLIGHT' | 'BLOCKED_CIRCUIT';
  sponsor?: string;
  nonce?: bigint;
  txHash?: string;
  raw?: string;
  reason: string;
  route?: RouteResult;
}

export interface BatchExecutionSummary {
  total: number;
  succeeded: number;
  blocked: number;
  dryRun: boolean;
  totalEstimatedReserveWei: bigint;
  results: BatchItemResult[];
}

export class SponsoredBatchExecutor {
  private readonly router: MultiSponsorRouter;
  private readonly nonces: SponsoredNonceManager;
  private readonly breaker?: GaslessCircuitBreaker;

  constructor(
    private readonly rpc: RpcClient,
    private readonly wallet: ethers.Wallet | ethers.HDNodeWallet,
    private readonly sponsors: SponsorCandidate[],
    options: {
      circuitBreaker?: GaslessCircuitBreaker;
      chainId?: bigint;
    } = {}
  ) {
    this.router = new MultiSponsorRouter(new SponsorShieldPreflight(rpc));
    this.nonces = new SponsoredNonceManager(rpc);
    this.breaker = options.circuitBreaker;
    this.chainId = options.chainId ?? BigInt(PHAROS_ATLANTIC.chainId);
  }

  private readonly chainId: bigint;

  async executeBatch(
    items: BatchTxItem[],
    options: { dryRun?: boolean; stopOnError?: boolean } = {}
  ): Promise<BatchExecutionSummary> {
    const dryRun = options.dryRun ?? true;
    const stopOnError = options.stopOnError ?? false;
    const results: BatchItemResult[] = [];
    let succeeded = 0;
    let blocked = 0;
    let totalReserveWei = 0n;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const id = item.id ?? `tx-${i + 1}`;

      if (this.breaker) {
        const gate = this.breaker.canExecute();
        if (!gate.allowed) {
          blocked++;
          results.push({
            index: i,
            id,
            status: 'BLOCKED_CIRCUIT',
            reason: gate.reason ?? `Circuit breaker is ${gate.state}; batch item skipped.`,
          });
          if (stopOnError) break;
          continue;
        }
      }

      const routed = await this.router.route(
        {
          sender: this.wallet.address,
          to: item.to,
          data: item.data ?? '0x',
          value: item.value ?? 0n,
          payerData: item.payerData ?? '0x',
        },
        this.sponsors
      );

      if (!routed.routed || !routed.selected?.decision.gasPlan) {
        blocked++;
        this.breaker?.recordOutcome(false);
        results.push({
          index: i,
          id,
          status: 'BLOCKED_PREFLIGHT',
          reason: routed.reason,
          route: routed,
        });
        if (stopOnError) break;
        continue;
      }

      const plan = routed.selected.decision.gasPlan;
      const nonce = await this.nonces.acquire(this.wallet.address);
      const signed = signSponsoredTransaction(this.wallet, {
        chainId: this.chainId,
        nonce,
        maxPriorityFeePerGas: plan.maxPriorityFeePerGas,
        maxFeePerGas: plan.maxFeePerGas,
        gasLimit: plan.gasLimit,
        to: item.to,
        value: item.value ?? 0n,
        data: item.data ?? '0x',
        payer: routed.selected.address,
        payerData: item.payerData ?? '0x',
      });

      totalReserveWei += plan.upfrontReserveWei;

      if (dryRun) {
        succeeded++;
        this.breaker?.recordOutcome(true);
        results.push({
          index: i,
          id,
          status: 'SIGNED_DRY_RUN',
          sponsor: routed.selected.address,
          nonce,
          txHash: signed.hash,
          raw: signed.raw,
          reason: `Dry-run signed via ${routed.selected.label}.`,
          route: routed,
        });
      } else {
        const hash = await this.rpc.call<string>('eth_sendRawTransaction', [signed.raw]);
        succeeded++;
        this.breaker?.recordOutcome(true);
        results.push({
          index: i,
          id,
          status: 'BROADCASTED',
          sponsor: routed.selected.address,
          nonce,
          txHash: hash,
          raw: signed.raw,
          reason: `Broadcasted via ${routed.selected.label}.`,
          route: routed,
        });
      }
    }

    return {
      total: items.length,
      succeeded,
      blocked,
      dryRun,
      totalEstimatedReserveWei: totalReserveWei,
      results,
    };
  }
}
