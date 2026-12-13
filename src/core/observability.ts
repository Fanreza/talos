// Observability, Multi-Block Range Auditing, Prometheus Metrics & Concurrency Race Analyzer

import { ethers } from 'ethers';
import { CHALLENGE_SPONSOR_ABI, PHAROS_ATLANTIC } from './constants.js';
import { SponsorRegistryReader } from './registry.js';
import { ReceiptForensics } from './forensics.js';
import type { RpcClient } from './rpc.js';
import type { CircuitSnapshot } from './circuitBreaker.js';
import type { FeeAttributionReport, SponsorAuditReport } from './types.js';

const challengeIface = new ethers.Interface(CHALLENGE_SPONSOR_ABI);
const QUOTA_RESERVED_TOPIC = challengeIface.getEvent('QuotaReserved')!.topicHash;

// ---------------------------------------------------------------------------
// 1. Multi-Block Range Vault Auditor (`scanSponsorBlocks`)
// ---------------------------------------------------------------------------

export interface BlockReconciliationRow {
  blockNumber: number;
  txCount: number;
  reservedWei: bigint;
  vaultBeforeWei: bigint;
  vaultAfterWei: bigint;
  vaultChargedWei: bigint;
}

export interface RangeAuditSummary {
  sponsor: string;
  fromBlock: number;
  toBlock: number;
  activeBlocks: number;
  totalEvents: number;
  totalReservedWei: bigint;
  totalVaultChargedWei: bigint;
  reservedToChargedRatio: number | null;
  blocks: BlockReconciliationRow[];
}

export async function scanSponsorBlocks(
  rpc: RpcClient,
  sponsorAddress: string,
  fromBlock: number,
  toBlock: number,
  registryAddress: string = PHAROS_ATLANTIC.contracts.sponsorRegistry
): Promise<RangeAuditSummary> {
  const sponsor = ethers.getAddress(sponsorAddress);
  const logs = await rpc.call<
    Array<{ blockNumber: string; transactionHash: string; topics: string[]; data: string }>
  >('eth_getLogs', [
    {
      address: sponsor,
      topics: [QUOTA_RESERVED_TOPIC],
      fromBlock: ethers.toQuantity(fromBlock),
      toBlock: ethers.toQuantity(toBlock),
    },
  ]);

  const byBlock = new Map<number, { txHashes: Set<string>; reservedWei: bigint }>();
  for (const log of logs ?? []) {
    const bn = Number(BigInt(log.blockNumber));
    const parsed = challengeIface.parseLog({ topics: log.topics, data: log.data });
    const reserved = parsed ? BigInt(parsed.args[2]) : 0n;
    const entry = byBlock.get(bn) ?? { txHashes: new Set<string>(), reservedWei: 0n };
    entry.txHashes.add(log.transactionHash);
    entry.reservedWei += reserved;
    byBlock.set(bn, entry);
  }

  const registry = new SponsorRegistryReader(rpc, registryAddress);
  const sortedBlocks = [...byBlock.keys()].sort((a, b) => a - b);
  const blocks: BlockReconciliationRow[] = [];
  let totalReservedWei = 0n;
  let totalVaultChargedWei = 0n;

  for (const bn of sortedBlocks) {
    const info = byBlock.get(bn)!;
    const [prev, curr] = await Promise.all([
      registry.getSponsorState(sponsor, ethers.toQuantity(bn > 0 ? bn - 1 : 0)),
      registry.getSponsorState(sponsor, ethers.toQuantity(bn)),
    ]);
    const charged =
      prev.lockedBalanceWei > curr.lockedBalanceWei
        ? prev.lockedBalanceWei - curr.lockedBalanceWei
        : 0n;
    totalReservedWei += info.reservedWei;
    totalVaultChargedWei += charged;
    blocks.push({
      blockNumber: bn,
      txCount: info.txHashes.size,
      reservedWei: info.reservedWei,
      vaultBeforeWei: prev.lockedBalanceWei,
      vaultAfterWei: curr.lockedBalanceWei,
      vaultChargedWei: charged,
    });
  }

  const reservedToChargedRatio =
    totalVaultChargedWei > 0n
      ? Number(totalReservedWei) / Number(totalVaultChargedWei)
      : null;

  return {
    sponsor,
    fromBlock,
    toBlock,
    activeBlocks: blocks.length,
    totalEvents: (logs ?? []).length,
    totalReservedWei,
    totalVaultChargedWei,
    reservedToChargedRatio,
    blocks,
  };
}

// ---------------------------------------------------------------------------
// 2. Prometheus Metrics Exporter (`formatPrometheusMetrics`)
// ---------------------------------------------------------------------------

export function formatPrometheusMetrics(
  audit: SponsorAuditReport,
  circuit?: CircuitSnapshot
): string {
  const s = audit.sponsor.toLowerCase();
  const lockedPros = Number(ethers.formatEther(audit.registry.lockedBalanceWei));
  const waterPros = Number(ethers.formatEther(audit.registry.estimatedWaterLevelWei));
  const headroomPros = Number(ethers.formatEther(audit.registry.headroomWei));
  const maxGasGwei = Number(ethers.formatUnits(audit.registry.maxGasPriceWei, 'gwei'));
  const lines = [
    '# HELP talos_vault_locked_pros Locked PROS balance in SponsorRegistry',
    '# TYPE talos_vault_locked_pros gauge',
    `talos_vault_locked_pros{sponsor="${s}"} ${lockedPros}`,
    '# HELP talos_vault_water_level_pros Estimated protocol water level in PROS',
    '# TYPE talos_vault_water_level_pros gauge',
    `talos_vault_water_level_pros{sponsor="${s}"} ${waterPros}`,
    '# HELP talos_vault_headroom_pros Headroom above water level in PROS',
    '# TYPE talos_vault_headroom_pros gauge',
    `talos_vault_headroom_pros{sponsor="${s}"} ${headroomPros}`,
    '# HELP talos_vault_max_gas_price_gwei Configured maxGasPriceOf cap in gwei',
    '# TYPE talos_vault_max_gas_price_gwei gauge',
    `talos_vault_max_gas_price_gwei{sponsor="${s}"} ${maxGasGwei}`,
    '# HELP talos_vault_is_exiting Whether sponsor has a pending withdrawal exit (1=yes, 0=no)',
    '# TYPE talos_vault_is_exiting gauge',
    `talos_vault_is_exiting{sponsor="${s}"} ${audit.registry.isExiting ? 1 : 0}`,
    '# HELP talos_vault_tx_runway Estimated sponsored transactions remaining above water level',
    '# TYPE talos_vault_tx_runway gauge',
    `talos_vault_tx_runway{sponsor="${s}"} ${audit.estimatedTxRunway.toString()}`,
  ];

  if (circuit) {
    const stateVal = circuit.state === 'CLOSED' ? 0 : circuit.state === 'HALF_OPEN' ? 1 : 2;
    lines.push(
      '# HELP talos_circuit_breaker_state Circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
      '# TYPE talos_circuit_breaker_state gauge',
      `talos_circuit_breaker_state{sponsor="${s}"} ${stateVal}`,
      '# HELP talos_circuit_breaker_revert_rate Rolling revert rate in window (0..1)',
      '# TYPE talos_circuit_breaker_revert_rate gauge',
      `talos_circuit_breaker_revert_rate{sponsor="${s}"} ${circuit.revertRate}`
    );
  }

  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// 3. Concurrency Race Execution Order Analyzer (`analyzeConcurrencyOrder`)
// ---------------------------------------------------------------------------

export interface ConcurrencyAnalysis {
  orderedTxs: Array<{
    rank: number;
    txHash: string;
    sender: string;
    blockNumber: number;
    transactionIndex: number;
    classification: FeeAttributionReport['classification'];
    status: FeeAttributionReport['status'];
  }>;
  sameBlock: boolean;
  approvedCount: number;
  declinedCount: number;
  atMostOneApproved: boolean;
}

export async function analyzeConcurrencyOrder(
  rpc: RpcClient,
  txHashes: string[]
): Promise<ConcurrencyAnalysis> {
  const forensics = new ReceiptForensics(rpc);
  const reports = await Promise.all(txHashes.map((h) => forensics.diagnose(h)));

  reports.sort((a, b) => {
    if (a.blockNumber !== b.blockNumber) return a.blockNumber - b.blockNumber;
    return a.transactionIndex - b.transactionIndex;
  });

  const orderedTxs = reports.map((r, i) => ({
    rank: i + 1,
    txHash: r.txHash,
    sender: r.sender,
    blockNumber: r.blockNumber,
    transactionIndex: r.transactionIndex,
    classification: r.classification,
    status: r.status,
  }));

  const uniqueBlocks = new Set(reports.map((r) => r.blockNumber));
  const approvedCount = reports.filter(
    (r) => r.classification === 'SPONSORED_SUCCESS' || r.classification === 'APPROVED_TARGET_REVERTED'
  ).length;
  const declinedCount = reports.filter((r) => r.classification === 'SPONSOR_POLICY_DECLINED').length;

  return {
    orderedTxs,
    sameBlock: uniqueBlocks.size === 1 && reports.length > 1,
    approvedCount,
    declinedCount,
    atMostOneApproved: approvedCount <= 1,
  };
}
