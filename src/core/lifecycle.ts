// Transaction Lifecycle Utilities for talos (Pharos 0x53)
// 1. SponsoredNonceManager: per-sender local nonce queue preventing rapid-send collisions
// 2. replaceSponsoredTx: Replace-By-Fee (speed-up) for stuck 0x53 txs clamped to payer gas cap
// 3. waitForSponsoredReceipt: deterministic polling with timeout + auto ReceiptForensics

import { ethers } from 'ethers';
import { decodeSponsoredTransaction, signSponsoredTransaction } from './codec.js';
import { SponsorRegistryReader } from './registry.js';
import { ReceiptForensics } from './forensics.js';
import type { RpcClient } from './rpc.js';
import type { FeeAttributionReport, SignedSponsoredTx } from './types.js';

// ---------------------------------------------------------------------------
// 1. SponsoredNonceManager
// ---------------------------------------------------------------------------

export class SponsoredNonceManager {
  private readonly rpc: RpcClient;
  private readonly nextNonce = new Map<string, bigint>();
  private readonly locks = new Map<string, Promise<void>>();

  constructor(rpc: RpcClient) {
    this.rpc = rpc;
  }

  private normalize(address: string): string {
    return ethers.getAddress(address).toLowerCase();
  }

  async acquire(address: string): Promise<bigint> {
    const key = this.normalize(address);
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((r) => {
      release = r;
    });
    this.locks.set(key, current);
    await prev;

    try {
      let nonce = this.nextNonce.get(key);
      if (nonce === undefined) {
        const hex = await this.rpc.call<string>('eth_getTransactionCount', [
          ethers.getAddress(address),
          'pending',
        ]);
        nonce = BigInt(hex);
      }
      this.nextNonce.set(key, nonce + 1n);
      return nonce;
    } finally {
      release();
    }
  }

  async sync(address: string): Promise<bigint> {
    const key = this.normalize(address);
    const hex = await this.rpc.call<string>('eth_getTransactionCount', [
      ethers.getAddress(address),
      'pending',
    ]);
    const onChain = BigInt(hex);
    this.nextNonce.set(key, onChain);
    return onChain;
  }

  reset(address?: string): void {
    if (address) {
      this.nextNonce.delete(this.normalize(address));
    } else {
      this.nextNonce.clear();
    }
  }
}

// ---------------------------------------------------------------------------
// 2. replaceSponsoredTx (Replace-By-Fee / Speed-Up)
// ---------------------------------------------------------------------------

export interface ReplaceSponsoredOptions {
  feeBumpPercent?: number; // default +20%
  broadcast?: boolean;
}

export interface ReplaceSponsoredResult {
  originalHash: string;
  replacement: SignedSponsoredTx;
  previousMaxFeePerGas: bigint;
  newMaxFeePerGas: bigint;
  clampedToPayerCap: boolean;
  broadcastedHash?: string;
}

export async function replaceSponsoredTx(
  rpc: RpcClient,
  senderWallet: ethers.Wallet | ethers.HDNodeWallet,
  raw0x53Hex: string,
  options: ReplaceSponsoredOptions = {}
): Promise<ReplaceSponsoredResult> {
  const decoded = decodeSponsoredTransaction(raw0x53Hex);
  if (decoded.sender.toLowerCase() !== senderWallet.address.toLowerCase()) {
    throw new Error(
      `Signer mismatch: wallet ${senderWallet.address} does not match tx sender ${decoded.sender}.`
    );
  }

  const bump = BigInt(options.feeBumpPercent ?? 20);
  const bumpedMaxFee = (decoded.maxFeePerGas * (100n + bump) + 99n) / 100n;
  const bumpedPriority = (decoded.maxPriorityFeePerGas * (100n + bump) + 99n) / 100n;

  const registry = new SponsorRegistryReader(rpc);
  const state = await registry.getSponsorState(decoded.payer);
  const clampedToPayerCap = state.maxGasPriceWei > 0n && bumpedMaxFee > state.maxGasPriceWei;
  const newMaxFeePerGas = clampedToPayerCap ? state.maxGasPriceWei : bumpedMaxFee;
  const newPriorityFee = bumpedPriority > newMaxFeePerGas ? newMaxFeePerGas : bumpedPriority;

  if (newMaxFeePerGas <= decoded.maxFeePerGas) {
    throw new Error(
      `Cannot bump maxFeePerGas (${decoded.maxFeePerGas}) further without exceeding payer cap (${state.maxGasPriceWei}).`
    );
  }

  const replacement = signSponsoredTransaction(senderWallet, {
    chainId: decoded.chainId,
    nonce: decoded.nonce,
    maxPriorityFeePerGas: newPriorityFee,
    maxFeePerGas: newMaxFeePerGas,
    gasLimit: decoded.gasLimit,
    to: decoded.to,
    value: decoded.value,
    data: decoded.data,
    accessList: decoded.accessList,
    payer: decoded.payer,
    payerData: decoded.payerData,
  });

  let broadcastedHash: string | undefined;
  if (options.broadcast) {
    broadcastedHash = await rpc.call<string>('eth_sendRawTransaction', [replacement.raw]);
  }

  return {
    originalHash: decoded.hash,
    replacement,
    previousMaxFeePerGas: decoded.maxFeePerGas,
    newMaxFeePerGas,
    clampedToPayerCap,
    broadcastedHash,
  };
}

// ---------------------------------------------------------------------------
// 3. waitForSponsoredReceipt
// ---------------------------------------------------------------------------

export interface WaitReceiptResult {
  outcome: 'CONFIRMED' | 'INCONCLUSIVE_TIMEOUT';
  txHash: string;
  report?: FeeAttributionReport;
}

export async function waitForSponsoredReceipt(
  rpc: RpcClient,
  txHash: string,
  options?: { timeoutMs?: number; pollIntervalMs?: number }
): Promise<WaitReceiptResult> {
  const timeoutMs = options?.timeoutMs ?? 60_000;
  const pollIntervalMs = options?.pollIntervalMs ?? 1_500;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const receipt = await rpc.call<unknown>('eth_getTransactionReceipt', [txHash]);
    if (receipt) {
      const report = await new ReceiptForensics(rpc).diagnose(txHash);
      return { outcome: 'CONFIRMED', txHash, report };
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  return { outcome: 'INCONCLUSIVE_TIMEOUT', txHash };
}
