// Phantom-Burn & Off-Chain Revert Compensation Ledger
// Implements SPONSOR_POLICY_NOTES.md guidance for off-chain revert compensation

import { ethers } from 'ethers';
import type {
  CompensationEntry,
  CompensationLedgerReport,
  FeeAttributionReport,
} from './types.js';

export function buildCompensationLedger(reports: FeeAttributionReport[]): CompensationLedgerReport {
  const entries: CompensationEntry[] = reports.map((r) => {
    const eligibleForRefund = r.classification === 'APPROVED_TARGET_REVERTED';
    const reserved = r.quotaReservedLog?.reservedWei ?? r.upfrontReserveWei;
    const revertCompensationWei = eligibleForRefund ? reserved : 0n;
    const phantomWasteWei = r.phantomQuotaBurnWei;

    let reason = 'No off-chain revert refund required.';
    if (eligibleForRefund) {
      reason = `Approved willPay followed by target revert; compensate ${ethers.formatEther(revertCompensationWei)} PROS reserved quota off-chain (actual settled: ${ethers.formatEther(r.actualSettledWei)} PROS).`;
    } else if (r.classification === 'SPONSORED_SUCCESS' && phantomWasteWei > 0n) {
      reason = `Succeeded; upfront reservation exceeded actual settlement by ${ethers.formatEther(phantomWasteWei)} PROS (phantom burn).`;
    } else if (r.classification === 'SPONSOR_POLICY_DECLINED') {
      reason = 'Sponsor declined willPay; zero sponsor quota consumed.';
    }

    return {
      txHash: r.txHash,
      blockNumber: r.blockNumber,
      sender: r.sender,
      payer: r.payer,
      classification: r.classification,
      upfrontReserveWei: reserved,
      actualSettledWei: r.actualSettledWei,
      phantomWasteWei,
      revertCompensationWei,
      eligibleForRefund,
      reason,
    };
  });

  const totals = entries.reduce(
    (acc, e) => ({
      txCount: acc.txCount + 1,
      revertRefundCount: acc.revertRefundCount + (e.eligibleForRefund ? 1 : 0),
      totalUpfrontReserveWei: acc.totalUpfrontReserveWei + e.upfrontReserveWei,
      totalActualSettledWei: acc.totalActualSettledWei + e.actualSettledWei,
      totalPhantomWasteWei: acc.totalPhantomWasteWei + e.phantomWasteWei,
      totalRevertCompensationWei: acc.totalRevertCompensationWei + e.revertCompensationWei,
    }),
    {
      txCount: 0,
      revertRefundCount: 0,
      totalUpfrontReserveWei: 0n,
      totalActualSettledWei: 0n,
      totalPhantomWasteWei: 0n,
      totalRevertCompensationWei: 0n,
    }
  );

  return {
    generatedAt: new Date().toISOString(),
    entries,
    totals,
  };
}

export function exportLedgerCsv(ledger: CompensationLedgerReport): string {
  const header = [
    'txHash',
    'blockNumber',
    'sender',
    'payer',
    'classification',
    'upfrontReservePros',
    'actualSettledPros',
    'phantomWastePros',
    'revertCompensationPros',
    'eligibleForRefund',
  ].join(',');

  const rows = ledger.entries.map((e) =>
    [
      e.txHash,
      e.blockNumber,
      e.sender,
      e.payer ?? '',
      e.classification,
      ethers.formatEther(e.upfrontReserveWei),
      ethers.formatEther(e.actualSettledWei),
      ethers.formatEther(e.phantomWasteWei),
      ethers.formatEther(e.revertCompensationWei),
      String(e.eligibleForRefund),
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

export function exportLedgerMarkdown(ledger: CompensationLedgerReport): string {
  const lines = [
    '## Off-Chain Revert Compensation & Phantom-Burn Ledger',
    '',
    '| Tx Hash | Classification | Upfront Reserve (PROS) | Actual Settled (PROS) | Phantom Burn (PROS) | Revert Compensation (PROS) |',
    '| :--- | :--- | ---: | ---: | ---: | ---: |',
  ];

  for (const e of ledger.entries) {
    lines.push(
      `| \`${e.txHash.slice(0, 14)}...\` | \`${e.classification}\` | ${ethers.formatEther(e.upfrontReserveWei)} | ${ethers.formatEther(e.actualSettledWei)} | ${ethers.formatEther(e.phantomWasteWei)} | ${ethers.formatEther(e.revertCompensationWei)} |`
    );
  }

  lines.push(
    `| **TOTAL (${ledger.totals.txCount} txs)** | ${ledger.totals.revertRefundCount} revert refund(s) | **${ethers.formatEther(ledger.totals.totalUpfrontReserveWei)}** | **${ethers.formatEther(ledger.totals.totalActualSettledWei)}** | **${ethers.formatEther(ledger.totals.totalPhantomWasteWei)}** | **${ethers.formatEther(ledger.totals.totalRevertCompensationWei)}** |`
  );

  return lines.join('\n');
}
