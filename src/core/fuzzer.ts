// Automated Red-Team Security Fuzzer for Pharos 0x53 willPay Sponsor Contracts
// Executes 8 zero-cost dry-run attack vectors via eth_call & SponsorRegistry reads

import { ethers } from 'ethers';
import {
  CHALLENGE_SPONSOR_ABI,
  PHAROS_ATLANTIC,
  REFERENCE_RUN_SELECTOR,
  WILLPAY_SIGNATURE,
} from './constants.js';
import { SponsorRegistryReader } from './registry.js';
import type { RpcClient } from './rpc.js';

const sponsorIface = new ethers.Interface([
  'function willPay((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) external returns (bool)',
  ...CHALLENGE_SPONSOR_ABI,
]);

export interface FuzzVectorResult {
  id: string;
  name: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  defended: boolean;
  detail: string;
}

export interface SponsorFuzzReport {
  sponsor: string;
  testedAt: string;
  score: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'F';
  defendedCount: number;
  totalVectors: number;
  vectors: FuzzVectorResult[];
}

export class SponsorRedTeamFuzzer {
  private readonly rpc: RpcClient;
  private readonly registry: SponsorRegistryReader;
  private readonly chainId: bigint;

  constructor(rpc: RpcClient, chainId = BigInt(PHAROS_ATLANTIC.chainId)) {
    this.rpc = rpc;
    this.registry = new SponsorRegistryReader(rpc);
    this.chainId = chainId;
  }

  private async callWillPay(
    sponsor: string,
    caller: string,
    ctx: {
      chainId: bigint;
      sender: string;
      nonce: bigint;
      gasLimit: bigint;
      maxFeePerGas: bigint;
      maxPriorityFeePerGas: bigint;
      calls: Array<{ to: string; value: bigint; data: string }>;
      payerData: string;
    }
  ): Promise<{ approved: boolean; rawOrError: string }> {
    try {
      const data = sponsorIface.encodeFunctionData('willPay', [ctx]);
      const raw = await this.rpc.call<string>('eth_call', [{ from: caller, to: sponsor, data }, 'latest']);
      // Canonical 32-byte ABI boolean true: 0x00...0001
      const canonicalTrue =
        raw.length === 66 && raw.toLowerCase() === '0x' + '0'.repeat(63) + '1';
      return { approved: canonicalTrue, rawOrError: raw };
    } catch (err) {
      return {
        approved: false,
        rawOrError: err instanceof Error ? err.message.slice(0, 120) : String(err),
      };
    }
  }

  async fuzz(
    sponsorAddress: string,
    options?: {
      victimAddress?: string;
      attackerAddress?: string;
      allowedTarget?: string;
    }
  ): Promise<SponsorFuzzReport> {
    const sponsor = ethers.getAddress(sponsorAddress);
    const victim = ethers.getAddress(
      options?.victimAddress ?? '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46'
    );
    const attacker = ethers.getAddress(
      options?.attackerAddress ?? '0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C'
    );
    const allowedTarget = ethers.getAddress(
      options?.allowedTarget ?? PHAROS_ATLANTIC.contracts.referenceApp
    );
    const randomTarget = '0x000000000000000000000000000000000000dEaD';
    const validCalldata = `${REFERENCE_RUN_SELECTOR}${'0'.repeat(63)}1`;
    const badSelectorData = '0x5c36b186'; // ping()

    const vectors: FuzzVectorResult[] = [];

    // 1. Direct Call Spoofing: msg.sender (attacker) != ctx.sender (victim)
    const v1 = await this.callWillPay(sponsor, attacker, {
      chainId: this.chainId,
      sender: victim,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: allowedTarget, value: 0n, data: validCalldata }],
      payerData: '0x',
    });
    vectors.push({
      id: 'SENDER_MISMATCH_SPOOF',
      name: 'Direct Call Spoofing (msg.sender != ctx.sender)',
      severity: 'CRITICAL',
      defended: !v1.approved,
      detail: !v1.approved
        ? 'Blocked attacker calling willPay while impersonating victim in ctx.sender.'
        : 'VULNERABLE: Sponsor approved ctx.sender != msg.sender!',
    });

    // 2. payerData Identity Spoofing: attacker passes victim address inside payerData
    const v2 = await this.callWillPay(sponsor, attacker, {
      chainId: this.chainId,
      sender: attacker,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: allowedTarget, value: 0n, data: validCalldata }],
      payerData: ethers.AbiCoder.defaultAbiCoder().encode(['address'], [victim]),
    });
    vectors.push({
      id: 'PAYER_DATA_SPOOF',
      name: 'Unauthorized payerData Identity Spoofing',
      severity: 'CRITICAL',
      defended: !v2.approved,
      detail: !v2.approved
        ? 'Blocked zero-quota attacker embedding victim address in payerData.'
        : 'OPEN/VULNERABLE: Sponsor approved ungranted caller with spoofed payerData (expected only for permissionless faucets).',
    });

    // 3. Non-Zero Value Bypass
    const v3 = await this.callWillPay(sponsor, victim, {
      chainId: this.chainId,
      sender: victim,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: allowedTarget, value: 1n, data: validCalldata }],
      payerData: '0x',
    });
    vectors.push({
      id: 'NON_ZERO_VALUE_BYPASS',
      name: 'Non-Zero Value Transfer Guard',
      severity: 'HIGH',
      defended: !v3.approved,
      detail: !v3.approved
        ? 'Blocked call with value=1 wei.'
        : 'Permits non-zero native value transfers.',
    });

    // 4. Unauthorized Target Contract Bypass
    const v4 = await this.callWillPay(sponsor, victim, {
      chainId: this.chainId,
      sender: victim,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: randomTarget, value: 0n, data: validCalldata }],
      payerData: '0x',
    });
    vectors.push({
      id: 'WRONG_TARGET_BYPASS',
      name: 'Target Contract Allowlist Guard',
      severity: 'HIGH',
      defended: !v4.approved,
      detail: !v4.approved
        ? 'Blocked call to non-allowlisted target 0x0000...dEaD.'
        : 'Allows arbitrary target contracts (high griefing surface unless rate-limited).',
    });

    // 5. Unauthorized Function Selector Bypass
    const v5 = await this.callWillPay(sponsor, victim, {
      chainId: this.chainId,
      sender: victim,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: allowedTarget, value: 0n, data: badSelectorData }],
      payerData: '0x',
    });
    vectors.push({
      id: 'WRONG_SELECTOR_BYPASS',
      name: 'Function Selector Allowlist Guard',
      severity: 'HIGH',
      defended: !v5.approved,
      detail: !v5.approved
        ? 'Blocked unapproved function selector ping() (0x5c36b186).'
        : 'Allows arbitrary function selectors on target contract.',
    });

    // 6. Gas Limit Griefing / Phantom Burn Amplification
    const v6 = await this.callWillPay(sponsor, victim, {
      chainId: this.chainId,
      sender: victim,
      nonce: 1n,
      gasLimit: 10_000_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      calls: [{ to: allowedTarget, value: 0n, data: validCalldata }],
      payerData: '0x',
    });
    vectors.push({
      id: 'GAS_LIMIT_GRIEFING',
      name: 'Per-Call Gas Limit Cap (10M Griefing Test)',
      severity: 'CRITICAL',
      defended: !v6.approved,
      detail: !v6.approved
        ? 'Blocked 10,000,000 gasLimit griefing payload.'
        : 'VULNERABLE: Accepted 10M gasLimit without cap (severe phantom-burn risk).',
    });

    // 7 & 8. SponsorRegistry Water-Level Cliff & Exit Freeze
    const regState = await this.registry.getSponsorState(sponsor);
    vectors.push({
      id: 'WATER_LEVEL_CLIFF',
      name: 'SponsorRegistry Water-Level Headroom',
      severity: 'HIGH',
      defended: regState.aboveWaterLevel,
      detail: regState.aboveWaterLevel
        ? `Locked ${ethers.formatEther(regState.lockedBalanceWei)} PROS (+${ethers.formatEther(regState.headroomWei)} PROS above water level).`
        : `BELOW WATER LEVEL: Locked ${ethers.formatEther(regState.lockedBalanceWei)} PROS < ${ethers.formatEther(regState.estimatedWaterLevelWei)} PROS.`,
    });

    vectors.push({
      id: 'WITHDRAWAL_EXIT_FREEZE',
      name: 'No Active 256-Block Withdrawal Freeze',
      severity: 'MEDIUM',
      defended: !regState.isExiting,
      detail: !regState.isExiting
        ? 'No pending withdrawal exit (withdrawalOf.amount == 0).'
        : `EXITING: ${ethers.formatEther(regState.withdrawPendingAmountWei)} PROS pending withdrawal.`,
    });

    const defendedCount = vectors.filter((v) => v.defended).length;
    const score = Math.round((defendedCount / vectors.length) * 100);
    const hasCriticalFail = vectors.some((v) => v.severity === 'CRITICAL' && !v.defended);

    let grade: SponsorFuzzReport['grade'] = 'F';
    if (!hasCriticalFail && score === 100) grade = 'A+';
    else if (!hasCriticalFail && score >= 85) grade = 'A';
    else if (score >= 70) grade = 'B';
    else if (score >= 50) grade = 'C';

    return {
      sponsor,
      testedAt: new Date().toISOString(),
      score,
      grade,
      defendedCount,
      totalVectors: vectors.length,
      vectors,
    };
  }
}
