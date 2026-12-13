// AI Agent & Stablecoin Payment Modules for talos (Pharos 0x53)
// 1. x402 -> 0x53 Gasless Payment Bridge (HTTP 402 Payment Required settled with 0 PROS)
// 2. Stablecoin (USDC) Gas Fee Quoter (Circle / Pimlico ERC-20 Paymaster economics)
// 3. AgentSpendPolicy (Autonomous AI Agent spend cap, allowlist & kill-switch)

import { ethers } from 'ethers';
import { PHAROS_ATLANTIC } from './constants.js';
import { signSponsoredTransaction } from './codec.js';
import { SponsorShieldPreflight, type ExternalPolicyHook } from './preflight.js';
import type { PreflightDecision, PreflightRequest, SignedSponsoredTx } from './types.js';

const ERC20_TRANSFER_IFACE = new ethers.Interface([
  'function transfer(address to, uint256 amount) external returns (bool)',
]);

// ---------------------------------------------------------------------------
// 1. x402 -> 0x53 Gasless Payment Bridge
// ---------------------------------------------------------------------------

export interface X402PaymentChallenge {
  scheme: 'exact';
  network: string;
  tokenAddress: string;
  recipient: string;
  amountAtomic: bigint; // e.g. 1_000_000n = 1.00 USDC (6 decimals)
  resource?: string;
}

export interface X402GaslessPaymentResult {
  approved: boolean;
  decision: PreflightDecision;
  signed?: SignedSponsoredTx;
  paymentHeader?: string;
  reason: string;
}

export function encodeX402TransferCalldata(recipient: string, amountAtomic: bigint): string {
  return ERC20_TRANSFER_IFACE.encodeFunctionData('transfer', [
    ethers.getAddress(recipient),
    amountAtomic,
  ]);
}

export async function prepareX402GaslessPayment(params: {
  wallet: ethers.Wallet | ethers.HDNodeWallet;
  preflight: SponsorShieldPreflight;
  payer: string;
  challenge: X402PaymentChallenge;
  chainId?: bigint;
}): Promise<X402GaslessPaymentResult> {
  const calldata = encodeX402TransferCalldata(
    params.challenge.recipient,
    params.challenge.amountAtomic
  );
  const decision = await params.preflight.evaluate({
    sender: params.wallet.address,
    payer: params.payer,
    to: params.challenge.tokenAddress,
    data: calldata,
    value: 0n,
  });

  if (!decision.approved || !decision.gasPlan || decision.senderNonce === undefined) {
    return {
      approved: false,
      decision,
      reason: `x402 gasless preflight blocked (${decision.code}): ${decision.reason}`,
    };
  }

  const signed = signSponsoredTransaction(params.wallet, {
    chainId: params.chainId ?? BigInt(PHAROS_ATLANTIC.chainId),
    nonce: decision.senderNonce,
    maxPriorityFeePerGas: decision.gasPlan.maxPriorityFeePerGas,
    maxFeePerGas: decision.gasPlan.maxFeePerGas,
    gasLimit: decision.gasPlan.gasLimit,
    to: params.challenge.tokenAddress,
    value: 0n,
    data: calldata,
    payer: params.payer,
    payerData: '0x',
  });

  const paymentHeader = Buffer.from(
    JSON.stringify({
      x402Version: 1,
      scheme: params.challenge.scheme,
      network: params.challenge.network,
      txType: '0x53',
      txHash: signed.hash,
      rawTx: signed.raw,
      payer: signed.payer,
    })
  ).toString('base64');

  return {
    approved: true,
    decision,
    signed,
    paymentHeader,
    reason: `Ready to settle x402 payment (${params.challenge.amountAtomic} atomic units) with 0.0000 PROS via ${signed.payer}.`,
  };
}

// ---------------------------------------------------------------------------
// 2. Stablecoin (USDC) Gas Fee Quoter
// ---------------------------------------------------------------------------

export interface StablecoinQuoteOptions {
  gasLimit: bigint;
  maxFeePerGasWei: bigint;
  estimatedGasUsed?: bigint;
  prosPriceUsd?: number; // e.g., $0.50 per PROS
  markupBps?: number; // e.g., 1000 bps = 10% Pimlico/Alchemy sponsor markup
}

export interface StablecoinGasQuote {
  prosPriceUsd: number;
  markupBps: number;
  upfrontReservePros: string;
  estimatedSettledPros: string;
  baseCostUsd: string;
  sponsorMarkupUsd: string;
  totalChargeUsd: string;
  totalChargeUsdcMicro: bigint; // 6 decimals
}

export function quoteStablecoinGas(options: StablecoinQuoteOptions): StablecoinGasQuote {
  const prosPriceUsd = options.prosPriceUsd ?? 0.5;
  const markupBps = options.markupBps ?? 1000; // 10%
  const upfrontReserveWei = options.gasLimit * options.maxFeePerGasWei;
  const settledWei = (options.estimatedGasUsed ?? options.gasLimit) * options.maxFeePerGasWei;

  const upfrontReserveProsNum = Number(ethers.formatEther(upfrontReserveWei));
  const settledProsNum = Number(ethers.formatEther(settledWei));
  const baseUsd = upfrontReserveProsNum * prosPriceUsd;
  const markupUsd = baseUsd * (markupBps / 10_000);
  const totalUsd = baseUsd + markupUsd;
  const totalUsdcMicro = BigInt(Math.ceil(totalUsd * 1_000_000));

  return {
    prosPriceUsd,
    markupBps,
    upfrontReservePros: upfrontReserveProsNum.toFixed(6),
    estimatedSettledPros: settledProsNum.toFixed(6),
    baseCostUsd: baseUsd.toFixed(6),
    sponsorMarkupUsd: markupUsd.toFixed(6),
    totalChargeUsd: totalUsd.toFixed(6),
    totalChargeUsdcMicro: totalUsdcMicro,
  };
}

// ---------------------------------------------------------------------------
// 3. AgentSpendPolicy (Autonomous AI Agent Guardrail & Kill-Switch)
// ---------------------------------------------------------------------------

export interface AgentSpendPolicyOptions {
  maxTxPerSession: number;
  maxReserveWeiPerSession: bigint;
  allowedTargets?: string[];
  allowedSelectors?: string[];
}

export class AgentSpendPolicy {
  private readonly maxTxPerSession: number;
  private readonly maxReserveWeiPerSession: bigint;
  private readonly allowedTargets?: Set<string>;
  private readonly allowedSelectors?: Set<string>;
  private txCount = 0;
  private spentReserveWei = 0n;
  private killed = false;

  constructor(options: AgentSpendPolicyOptions) {
    this.maxTxPerSession = options.maxTxPerSession;
    this.maxReserveWeiPerSession = options.maxReserveWeiPerSession;
    this.allowedTargets = options.allowedTargets
      ? new Set(options.allowedTargets.map((a) => ethers.getAddress(a).toLowerCase()))
      : undefined;
    this.allowedSelectors = options.allowedSelectors
      ? new Set(options.allowedSelectors.map((s) => s.toLowerCase()))
      : undefined;
  }

  kill(): void {
    this.killed = true;
  }

  recordSpend(reserveWei: bigint): void {
    this.txCount += 1;
    this.spentReserveWei += reserveWei;
  }

  getStats() {
    return {
      killed: this.killed,
      txCount: this.txCount,
      maxTxPerSession: this.maxTxPerSession,
      spentReserveWei: this.spentReserveWei,
      maxReserveWeiPerSession: this.maxReserveWeiPerSession,
    };
  }

  evaluateRequest(
    req: PreflightRequest,
    estimatedReserveWei = 0n
  ): { allowed: boolean; reason: string } {
    if (this.killed) {
      return { allowed: false, reason: 'AgentSpendPolicy kill-switch is active.' };
    }
    if (this.txCount >= this.maxTxPerSession) {
      return {
        allowed: false,
        reason: `Agent session tx cap reached (${this.txCount}/${this.maxTxPerSession}).`,
      };
    }
    if (this.spentReserveWei + estimatedReserveWei > this.maxReserveWeiPerSession) {
      return {
        allowed: false,
        reason: `Agent session spend cap exceeded (${ethers.formatEther(this.spentReserveWei + estimatedReserveWei)} > ${ethers.formatEther(this.maxReserveWeiPerSession)} PROS).`,
      };
    }
    if (this.allowedTargets && !this.allowedTargets.has(ethers.getAddress(req.to).toLowerCase())) {
      return {
        allowed: false,
        reason: `Target ${req.to} is not in AgentSpendPolicy allowlist.`,
      };
    }
    if (this.allowedSelectors) {
      const sel = (req.data ?? '0x').slice(0, 10).toLowerCase();
      if (!this.allowedSelectors.has(sel)) {
        return {
          allowed: false,
          reason: `Selector ${sel} is not in AgentSpendPolicy allowlist.`,
        };
      }
    }
    return { allowed: true, reason: 'Allowed by AgentSpendPolicy.' };
  }

  asPolicyHook(): ExternalPolicyHook {
    return async (req: PreflightRequest) => this.evaluateRequest(req);
  }
}
