// 4-Way Receipt Forensics Engine & Pre-Inclusion RPC Error Decoder

import { ethers } from 'ethers';
import {
  CHALLENGE_SPONSOR_ABI,
  PHAROS_ATLANTIC,
  PRE_INCLUSION_RPC_ERRORS,
} from './constants.js';
import type { RpcClient } from './rpc.js';
import type { FailureClassification, FeeAttributionReport } from './types.js';

const challengeIface = new ethers.Interface(CHALLENGE_SPONSOR_ABI);

export interface DecodedRpcError {
  matched: boolean;
  classification: FailureClassification;
  code: string;
  remediation: string;
  rawMessage: string;
}

export function decodePreInclusionRpcError(errorMessage: string): DecodedRpcError {
  for (const [key, info] of Object.entries(PRE_INCLUSION_RPC_ERRORS)) {
    if (errorMessage.includes(key)) {
      return {
        matched: true,
        classification: 'PRE_INCLUSION_RPC_REJECTED',
        code: info.code,
        remediation: info.remediation,
        rawMessage: errorMessage,
      };
    }
  }
  return {
    matched: false,
    classification: 'PRE_INCLUSION_RPC_REJECTED',
    code: 'UNKNOWN_RPC_REJECTION',
    remediation: 'Inspect full RPC error message and run 6-stage preflight diagnostics.',
    rawMessage: errorMessage,
  };
}

interface RawRpcTx {
  hash: string;
  type?: string;
  from: string;
  to: string | null;
  gas: string;
  maxFeePerGas?: string;
  gasPrice?: string;
  payer?: string;
}

interface RawRpcReceipt {
  transactionHash: string;
  blockNumber: string;
  transactionIndex: string;
  type?: string;
  status: string;
  gasUsed: string;
  effectiveGasPrice?: string;
  logs: Array<{
    address: string;
    topics: string[];
    data: string;
  }>;
}

export class ReceiptForensics {
  private readonly rpc: RpcClient;
  private readonly explorerUrl: string;

  constructor(rpc: RpcClient, explorerUrl: string = PHAROS_ATLANTIC.explorerUrl) {
    this.rpc = rpc;
    this.explorerUrl = explorerUrl;
  }

  async diagnose(txHash: string): Promise<FeeAttributionReport> {
    const [tx, receipt] = await Promise.all([
      this.rpc.call<RawRpcTx | null>('eth_getTransactionByHash', [txHash]),
      this.rpc.call<RawRpcReceipt | null>('eth_getTransactionReceipt', [txHash]),
    ]);

    if (!tx || !receipt) {
      throw new Error(`Transaction or receipt not found on chain for ${txHash}`);
    }

    const blockNumber = Number(BigInt(receipt.blockNumber));
    const prevBlockTag = ethers.toQuantity(blockNumber > 0 ? blockNumber - 1 : 0);
    const currBlockTag = receipt.blockNumber;

    const sender = ethers.getAddress(tx.from);
    const payer = tx.payer ? ethers.getAddress(tx.payer) : null;
    const to = tx.to ? ethers.getAddress(tx.to) : null;
    const gasLimit = BigInt(tx.gas);
    const gasUsed = BigInt(receipt.gasUsed);
    const maxFeePerGas = BigInt(tx.maxFeePerGas ?? tx.gasPrice ?? '0x0');
    const effectiveGasPrice = BigInt(receipt.effectiveGasPrice ?? tx.gasPrice ?? '0x0');
    const upfrontReserveWei = gasLimit * maxFeePerGas;
    const actualSettledWei = gasUsed * effectiveGasPrice;
    const phantomQuotaBurnWei =
      upfrontReserveWei > actualSettledWei ? upfrontReserveWei - actualSettledWei : 0n;

    const [balBeforeHex, balAfterHex] = await Promise.all([
      this.rpc.call<string>('eth_getBalance', [sender, prevBlockTag]),
      this.rpc.call<string>('eth_getBalance', [sender, currBlockTag]),
    ]);
    const senderBalanceBeforeWei = BigInt(balBeforeHex);
    const senderBalanceAfterWei = BigInt(balAfterHex);
    const senderBalanceDeltaWei = senderBalanceAfterWei - senderBalanceBeforeWei;

    // Detect QuotaReserved log from sponsor contract
    let quotaReservedLog: FeeAttributionReport['quotaReservedLog'];
    for (const log of receipt.logs ?? []) {
      try {
        const parsed = challengeIface.parseLog({ topics: log.topics, data: log.data });
        if (parsed && parsed.name === 'QuotaReserved') {
          quotaReservedLog = {
            sender: ethers.getAddress(String(parsed.args[0])),
            nonce: BigInt(parsed.args[1]),
            reservedWei: BigInt(parsed.args[2]),
            remainingWei: BigInt(parsed.args[3]),
          };
          break;
        }
      } catch {
        // non-matching log
      }
    }

    // Attempt to read ChallengeSponsor remainingBudgetWei at N-1 and N
    let sponsorBudgetBeforeWei: bigint | undefined;
    let sponsorBudgetAfterWei: bigint | undefined;
    let sponsorBudgetDeltaWei: bigint | undefined;
    if (payer) {
      try {
        const callData = challengeIface.encodeFunctionData('remainingBudgetWei', [sender]);
        const [bPrev, bCurr] = await Promise.all([
          this.rpc.call<string>('eth_call', [{ to: payer, data: callData }, prevBlockTag]),
          this.rpc.call<string>('eth_call', [{ to: payer, data: callData }, currBlockTag]),
        ]);
        if (bPrev && bPrev.length === 66 && bCurr && bCurr.length === 66) {
          sponsorBudgetBeforeWei = BigInt(bPrev);
          sponsorBudgetAfterWei = BigInt(bCurr);
          sponsorBudgetDeltaWei = sponsorBudgetAfterWei - sponsorBudgetBeforeWei;
        }
      } catch {
        // Sponsor does not expose remainingBudgetWei
      }
    }

    const status: 'SUCCESS' | 'REVERTED' = BigInt(receipt.status) === 1n ? 'SUCCESS' : 'REVERTED';
    const senderPaidGas = senderBalanceDeltaWei < 0n && -senderBalanceDeltaWei >= actualSettledWei;

    let classification: FailureClassification;
    let summary: string;

    if (status === 'SUCCESS') {
      classification = 'SPONSORED_SUCCESS';
      summary = senderPaidGas
        ? `Transaction succeeded, but sender balance decreased by ${ethers.formatEther(-senderBalanceDeltaWei)} PROS.`
        : `Sponsor (${payer ?? 'unknown'}) covered ${ethers.formatEther(actualSettledWei)} PROS gas; sender balance unchanged.`;
    } else if (quotaReservedLog || (sponsorBudgetDeltaWei !== undefined && sponsorBudgetDeltaWei < 0n) || !senderPaidGas) {
      classification = 'APPROVED_TARGET_REVERTED';
      summary = `Sponsor approved willPay (QuotaReserved=${quotaReservedLog ? ethers.formatEther(quotaReservedLog.reservedWei) + ' PROS' : 'yes'}), but target reverted. Sponsor paid ${ethers.formatEther(actualSettledWei)} PROS and quota was burned.`;
    } else {
      classification = 'SPONSOR_POLICY_DECLINED';
      summary = `Sponsor declined willPay (no QuotaReserved log, budget unchanged). Included with status 0x0; sender paid ${ethers.formatEther(-senderBalanceDeltaWei)} PROS gas.`;
    }

    return {
      txHash: receipt.transactionHash,
      explorerUrl: `${this.explorerUrl}/tx/${receipt.transactionHash}`,
      blockNumber,
      transactionIndex: Number(BigInt(receipt.transactionIndex)),
      txType: receipt.type ?? tx.type ?? '0x53',
      status,
      classification,
      sender,
      payer,
      to,
      gasLimit,
      gasUsed,
      maxFeePerGas,
      effectiveGasPrice,
      upfrontReserveWei,
      actualSettledWei,
      phantomQuotaBurnWei,
      senderBalanceBeforeWei,
      senderBalanceAfterWei,
      senderBalanceDeltaWei,
      senderPaidGas,
      quotaReservedLog,
      sponsorBudgetBeforeWei,
      sponsorBudgetAfterWei,
      sponsorBudgetDeltaWei,
      summary,
    };
  }
}
