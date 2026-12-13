// 1-Line Drop-In Pharos 0x53 Gasless Client Adapter (`withPharosGasless`)
// Combines Preflight Firewall + Base-Fee Optimizer + Multi-Sponsor Failover + Circuit Breaker + 0x53 Signer

import { ethers } from 'ethers';
import { PHAROS_ATLANTIC } from './constants.js';
import { PharosRpcClient, type RpcClient } from './rpc.js';
import { SponsorShieldPreflight, type PreflightOptions } from './preflight.js';
import { MultiSponsorRouter } from './router.js';
import { GaslessCircuitBreaker, type CircuitBreakerOptions } from './circuitBreaker.js';
import { signSponsoredTransaction } from './codec.js';
import type { RouteResult, SignedSponsoredTx, SponsorCandidate } from './types.js';

export interface WithPharosGaslessOptions {
  rpc?: RpcClient;
  rpcUrl?: string;
  chainId?: bigint;
  sponsors: SponsorCandidate[];
  preflightOptions?: PreflightOptions;
  circuitBreaker?: CircuitBreakerOptions;
}

export interface SendSponsoredParams {
  to: string;
  data?: string;
  value?: bigint;
  payerData?: string;
  gasLimitOverride?: bigint;
  dryRun?: boolean;
}

export interface SendSponsoredResult {
  status: 'DRY_RUN_READY' | 'BROADCASTED' | 'BLOCKED_CIRCUIT_OPEN' | 'BLOCKED_PREFLIGHT';
  route?: RouteResult;
  signed?: SignedSponsoredTx;
  txHash?: string;
  explorerUrl?: string;
  reason: string;
}

export class PharosGaslessClient {
  public readonly wallet: ethers.Wallet | ethers.HDNodeWallet;
  public readonly rpc: RpcClient;
  public readonly preflight: SponsorShieldPreflight;
  public readonly router: MultiSponsorRouter;
  public readonly circuitBreaker: GaslessCircuitBreaker;
  private readonly chainId: bigint;
  private readonly sponsors: SponsorCandidate[];

  constructor(wallet: ethers.Wallet | ethers.HDNodeWallet, options: WithPharosGaslessOptions) {
    this.wallet = wallet;
    this.rpc = options.rpc ?? new PharosRpcClient(options.rpcUrl ?? PHAROS_ATLANTIC.defaultRpcUrl);
    this.chainId = options.chainId ?? BigInt(PHAROS_ATLANTIC.chainId);
    this.sponsors = options.sponsors;
    this.preflight = new SponsorShieldPreflight(this.rpc, {
      chainId: this.chainId,
      ...options.preflightOptions,
    });
    this.router = new MultiSponsorRouter(this.preflight);
    this.circuitBreaker = new GaslessCircuitBreaker(options.circuitBreaker);
  }

  async sendSponsored(params: SendSponsoredParams): Promise<SendSponsoredResult> {
    const cbGate = this.circuitBreaker.canExecute();
    if (!cbGate.allowed) {
      return {
        status: 'BLOCKED_CIRCUIT_OPEN',
        reason: cbGate.reason ?? 'Gasless circuit breaker is OPEN.',
      };
    }

    const route = await this.router.route(
      {
        sender: this.wallet.address,
        to: params.to,
        data: params.data ?? '0x',
        value: params.value ?? 0n,
        payerData: params.payerData ?? '0x',
        gasLimitOverride: params.gasLimitOverride,
      },
      this.sponsors
    );

    if (!route.routed || !route.selected || !route.selected.decision.gasPlan || route.selected.decision.senderNonce === undefined) {
      this.circuitBreaker.recordOutcome(false);
      return {
        status: 'BLOCKED_PREFLIGHT',
        route,
        reason: route.reason,
      };
    }

    const gasPlan = route.selected.decision.gasPlan;
    const signed = signSponsoredTransaction(this.wallet, {
      chainId: this.chainId,
      nonce: route.selected.decision.senderNonce,
      maxPriorityFeePerGas: gasPlan.maxPriorityFeePerGas,
      maxFeePerGas: gasPlan.maxFeePerGas,
      gasLimit: gasPlan.gasLimit,
      to: params.to,
      value: params.value ?? 0n,
      data: params.data ?? '0x',
      payer: route.selected.address,
      payerData: params.payerData ?? '0x',
    });

    if (params.dryRun) {
      return {
        status: 'DRY_RUN_READY',
        route,
        signed,
        reason: `Dry-run passed via ${route.selected.label} (reserve=${ethers.formatEther(gasPlan.upfrontReserveWei)} PROS).`,
      };
    }

    try {
      const txHash = await this.rpc.call<string>('eth_sendRawTransaction', [signed.raw]);
      this.circuitBreaker.recordOutcome(true);
      return {
        status: 'BROADCASTED',
        route,
        signed,
        txHash,
        explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${txHash}`,
        reason: `Broadcasted type-0x53 tx via ${route.selected.label}.`,
      };
    } catch (err) {
      this.circuitBreaker.recordOutcome(false);
      throw err;
    }
  }
}

export function withPharosGasless(
  wallet: ethers.Wallet | ethers.HDNodeWallet,
  options: WithPharosGaslessOptions
): PharosGaslessClient {
  return new PharosGaslessClient(wallet, options);
}
