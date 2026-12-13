// Automated 6-Point Sponsor Trust & Readiness Auditor
// Implements the "Before relying on someone else's sponsor" checklist in SPONSOR_POLICY_NOTES.md

import { ethers } from 'ethers';
import { SponsorRegistryReader } from './registry.js';
import type { RpcClient } from './rpc.js';
import type { AuditCheckItem, SponsorAuditReport } from './types.js';

export class SponsorTrustAuditor {
  private readonly rpc: RpcClient;
  private readonly registry: SponsorRegistryReader;

  constructor(rpc: RpcClient, registryAddress?: string) {
    this.rpc = rpc;
    this.registry = new SponsorRegistryReader(rpc, registryAddress);
  }

  async audit(sponsorAddress: string, avgGasPerTx = 65_000n): Promise<SponsorAuditReport> {
    const [registryState, gasPriceHex] = await Promise.all([
      this.registry.getSponsorState(sponsorAddress),
      this.rpc.call<string>('eth_gasPrice', []),
    ]);
    const networkGasPriceWei = BigInt(gasPriceHex);
    const erc165 = await this.registry.checkErc165Compliance(
      registryState.sponsor,
      registryState.isContractPayer
    );

    const checks: AuditCheckItem[] = [];

    // 1. Payer type / bytecode
    checks.push({
      id: 'payer_code',
      label: 'Payer Bytecode & Type',
      status: registryState.isContractPayer ? 'PASS' : 'WARN',
      detail: registryState.isContractPayer
        ? `Contract payer deployed (${registryState.codeBytes} bytes).`
        : 'EOA payer (0 code bytes); relies on 65-byte off-chain ECDSA payer_data.',
    });

    // 2. ERC-165 3-probe compliance (optional on Atlantic v0.19.0, required in upcoming registry upgrades)
    checks.push({
      id: 'erc165_isponsor',
      label: 'ERC-165 ISponsor (0x1e0cf379)',
      status: !erc165.applicable ? 'PASS' : erc165.passed ? 'PASS' : 'WARN',
      detail: erc165.applicable
        ? erc165.passed
          ? '0x01ffc9a7=true, 0xffffffff=false, 0x1e0cf379=true.'
          : 'IERC165 not exposed (optional on Atlantic v0.19.0; willPay 0x1e0cf379 is invoked directly).'
        : 'Exempt (EOA payer).',
    });

    // 3. Vault water level & headroom
    const headroomPros = Number(ethers.formatEther(registryState.headroomWei));
    checks.push({
      id: 'water_level',
      label: 'SponsorRegistry Water Level',
      status: !registryState.aboveWaterLevel
        ? 'FAIL'
        : headroomPros < 5
          ? 'WARN'
          : 'PASS',
      detail: `Locked ${ethers.formatEther(registryState.lockedBalanceWei)} PROS vs water level ${ethers.formatEther(registryState.estimatedWaterLevelWei)} PROS (headroom: ${ethers.formatEther(registryState.headroomWei)} PROS).`,
    });

    // 4. Withdrawal exit status
    checks.push({
      id: 'withdraw_status',
      label: 'Withdrawal Exit Check',
      status: registryState.isExiting ? 'FAIL' : 'PASS',
      detail: registryState.isExiting
        ? `EXITING: ${ethers.formatEther(registryState.withdrawPendingAmountWei)} PROS pending withdrawal (ready block ${registryState.withdrawReadyBlock}).`
        : 'No pending withdrawal (withdrawalOf.amount == 0).',
    });

    // 5. Gas price cap vs network
    checks.push({
      id: 'gas_price_cap',
      label: 'Max Gas Price Cap',
      status:
        registryState.maxGasPriceWei === 0n
          ? 'FAIL'
          : registryState.maxGasPriceWei < networkGasPriceWei
            ? 'FAIL'
            : 'PASS',
      detail: `Vault cap ${ethers.formatUnits(registryState.maxGasPriceWei, 'gwei')} gwei vs network ${ethers.formatUnits(networkGasPriceWei, 'gwei')} gwei.`,
    });

    // 6. Runway estimation (headroom above water level / avg tx cost)
    const txCostWei = avgGasPerTx * (networkGasPriceWei > 0n ? networkGasPriceWei : 10_000_000_000n);
    const estimatedTxRunway =
      registryState.headroomWei > 0n && txCostWei > 0n
        ? registryState.headroomWei / txCostWei
        : 0n;

    checks.push({
      id: 'tx_runway',
      label: 'Estimated Sponsored Tx Runway',
      status: estimatedTxRunway === 0n ? 'FAIL' : estimatedTxRunway < 100n ? 'WARN' : 'PASS',
      detail: `~${estimatedTxRunway.toLocaleString()} txs above water level at ${avgGasPerTx} gas & ${ethers.formatUnits(networkGasPriceWei, 'gwei')} gwei.`,
    });

    const hasFail = checks.some((c) => c.status === 'FAIL');
    const hasWarn = checks.some((c) => c.status === 'WARN');

    return {
      sponsor: registryState.sponsor,
      verdict: hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS',
      checkedAt: new Date().toISOString(),
      networkGasPriceWei,
      estimatedTxRunway,
      registry: registryState,
      erc165,
      checks,
    };
  }
}
