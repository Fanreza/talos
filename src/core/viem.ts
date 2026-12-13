// Zero-Dependency viem / wagmi Structural Adapter for Pharos Type-0x53 Sponsored Transactions

import { PHAROS_ATLANTIC } from './constants.js';
import { ReceiptForensics } from './forensics.js';
import { SponsorShieldPreflight } from './preflight.js';
import { MultiSponsorRouter } from './router.js';
import { fromEip1193Provider, type Eip1193ProviderLike, type RpcClient } from './rpc.js';
import type { FeeAttributionReport, PreflightDecision, RouteResult, SponsorCandidate } from './types.js';

/** Minimal structural shape matching viem PublicClient / WalletClient (zero runtime dep on viem). */
export interface ViemClientLike {
  request?: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  transport?: {
    request?: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  };
  account?: { address: string };
}

export interface ViemSponsoredAdapterOptions {
  /** Default sponsor candidates for route(). */
  sponsors?: SponsorCandidate[];
  /** Default single sponsor for preflight(). */
  defaultSponsor?: string;
}

export interface ViemSponsoredAdapter {
  rpc: RpcClient;
  preflight(params: {
    sender?: string;
    payer?: string;
    to: string;
    data?: string;
    value?: bigint;
    payerData?: string;
    gasLimitOverride?: bigint;
  }): Promise<PreflightDecision>;
  route(params: {
    sender?: string;
    to: string;
    data?: string;
    value?: bigint;
    payerData?: string;
    sponsors?: SponsorCandidate[];
  }): Promise<RouteResult>;
  diagnose(txHash: string): Promise<FeeAttributionReport>;
  sendRawSponsored(raw0x53Hex: string): Promise<string>;
}

/**
 * Wraps any viem PublicClient or WalletClient without requiring viem as a dependency.
 */
export function createViemSponsoredAdapter(
  client: ViemClientLike,
  options: ViemSponsoredAdapterOptions = {}
): ViemSponsoredAdapter {
  const requestFn = client.request?.bind(client) ?? client.transport?.request?.bind(client.transport);
  if (!requestFn) {
    throw new Error('viem client must expose request({ method, params }) or transport.request');
  }

  const providerLike: Eip1193ProviderLike = {
    request: ({ method, params }) => requestFn({ method, params }),
  };
  const rpc = fromEip1193Provider(providerLike, 'viem-transport');
  const preflightEngine = new SponsorShieldPreflight(rpc);
  const router = new MultiSponsorRouter(preflightEngine);
  const forensics = new ReceiptForensics(rpc);

  const defaultSponsors: SponsorCandidate[] = options.sponsors ?? [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ];

  function resolveSender(explicit?: string): string {
    const addr = explicit ?? client.account?.address;
    if (!addr) {
      throw new Error('Missing sender address (pass sender or use a viem WalletClient with account)');
    }
    return addr;
  }

  return {
    rpc,
    preflight(params) {
      return preflightEngine.evaluate({
        sender: resolveSender(params.sender),
        payer: params.payer ?? options.defaultSponsor ?? PHAROS_ATLANTIC.contracts.challengeSponsor,
        to: params.to,
        data: params.data ?? '0x',
        value: params.value ?? 0n,
        payerData: params.payerData ?? '0x',
        gasLimitOverride: params.gasLimitOverride,
      });
    },
    route(params) {
      return router.route(
        {
          sender: resolveSender(params.sender),
          to: params.to,
          data: params.data ?? '0x',
          value: params.value ?? 0n,
          payerData: params.payerData ?? '0x',
        },
        params.sponsors ?? defaultSponsors
      );
    },
    diagnose(txHash: string) {
      return forensics.diagnose(txHash);
    },
    sendRawSponsored(raw0x53Hex: string) {
      return rpc.call<string>('eth_sendRawTransaction', [raw0x53Hex]);
    },
  };
}
