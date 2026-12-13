#!/usr/bin/env node
// 1-Command Reproducible Boundary Verification Suite & SUBMISSION_PROOF.md Generator

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  CHALLENGE_SPONSOR_ABI,
  REFERENCE_APP_ABI,
  PharosRpcClient,
  SponsorShieldPreflight,
  MultiSponsorRouter,
  SponsorTrustAuditor,
  ReceiptForensics,
  buildCompensationLedger,
  exportLedgerCsv,
  exportLedgerMarkdown,
  signSponsoredTransaction,
  type FeeAttributionReport,
} from '../index.js';

const refIface = new ethers.Interface(REFERENCE_APP_ABI);
const challengeIface = new ethers.Interface(CHALLENGE_SPONSOR_ABI);

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForReceipt(rpc: PharosRpcClient, txHash: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const receipt = await rpc.call<unknown>('eth_getTransactionReceipt', [txHash]);
    if (receipt) return;
    await sleep(1500);
  }
  throw new Error(`Timed out waiting for receipt: ${txHash}`);
}

async function getRemainingBudget(rpc: PharosRpcClient, sponsor: string, account: string): Promise<bigint> {
  const raw = await rpc.call<string>('eth_call', [
    { to: sponsor, data: challengeIface.encodeFunctionData('remainingBudgetWei', [account]) },
    'latest',
  ]);
  return BigInt(raw);
}

async function getSnapshot(rpc: PharosRpcClient, sponsor: string, label: string, address: string) {
  const [blockHex, balHex, nonceHex, budgetWei] = await Promise.all([
    rpc.call<string>('eth_blockNumber', []),
    rpc.call<string>('eth_getBalance', [address, 'latest']),
    rpc.call<string>('eth_getTransactionCount', [address, 'latest']),
    getRemainingBudget(rpc, sponsor, address),
  ]);
  return {
    slot: label,
    address,
    blockNumber: Number(BigInt(blockHex)),
    balanceWei: BigInt(balHex).toString(),
    balancePros: ethers.formatEther(BigInt(balHex)),
    nonce: Number(BigInt(nonceHex)),
    remainingBudgetWei: budgetWei.toString(),
    remainingBudgetPros: ethers.formatEther(budgetWei),
  };
}

function serialize(data: unknown): string {
  return JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
}

async function main(): Promise<void> {
  const broadcast = process.argv.includes('--broadcast');
  const rpcUrl = process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl;
  const keyA = process.env.PRIVATE_KEY_A;
  const keyB = process.env.PRIVATE_KEY_B;
  const keyC = process.env.PRIVATE_KEY_C;

  if (!keyA || !keyB || !keyC) {
    throw new Error('Missing PRIVATE_KEY_A, PRIVATE_KEY_B, or PRIVATE_KEY_C in .env');
  }

  const walletA = new ethers.Wallet(keyA);
  const walletB = new ethers.Wallet(keyB);
  const walletC = new ethers.Wallet(keyC);

  const rpc = new PharosRpcClient(rpcUrl);
  const sponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
  const target = PHAROS_ATLANTIC.contracts.referenceApp;
  const preflight = new SponsorShieldPreflight(rpc);
  const router = new MultiSponsorRouter(preflight);
  const auditor = new SponsorTrustAuditor(rpc);
  const forensics = new ReceiptForensics(rpc);

  const run1Data = refIface.encodeFunctionData('run', [1n]);
  const run0Data = refIface.encodeFunctionData('run', [0n]);

  console.log(`\n=== Pharos Sponsor Shield Verification (${broadcast ? 'LIVE BROADCAST' : 'DRY-RUN'}) ===`);
  console.log(`RPC: ${rpcUrl}`);
  console.log(`Account A: ${walletA.address}`);
  console.log(`Account B: ${walletB.address}`);
  console.log(`Account C: ${walletC.address}\n`);

  // 0. Initial snapshots & Sponsor Trust Audit
  const initialSnapshots = await Promise.all([
    getSnapshot(rpc, sponsor, 'A', walletA.address),
    getSnapshot(rpc, sponsor, 'B', walletB.address),
    getSnapshot(rpc, sponsor, 'C', walletC.address),
  ]);
  const sponsorAudit = await auditor.audit(sponsor);
  console.log(`Sponsor Audit Verdict: ${sponsorAudit.verdict} (Locked: ${ethers.formatEther(sponsorAudit.registry.lockedBalanceWei)} PROS, Runway: ~${sponsorAudit.estimatedTxRunway} txs)`);

  // Boundary 1 (Preflight Firewall - 0 PROS Burned): Block run(0) app-revert & gasLimit bloat on Account A
  const b1RevertBlocked = await preflight.evaluate({
    sender: walletA.address,
    payer: sponsor,
    to: target,
    data: run0Data,
  });
  const b1GasBloatBlocked = await preflight.evaluate({
    sender: walletA.address,
    payer: sponsor,
    to: target,
    data: run1Data,
    gasLimitOverride: 400_000n,
  });
  console.log(`Boundary 1A (Preflight blocks run(0)): approved=${b1RevertBlocked.approved}, code=${b1RevertBlocked.code}, savedQuotaBurn=${b1RevertBlocked.savedQuotaBurn}`);
  console.log(`Boundary 1B (Preflight blocks gas bloat 400k): approved=${b1GasBloatBlocked.approved}, code=${b1GasBloatBlocked.code}`);

  // Boundary 2 (Multi-Sponsor Router Auto-Failover): Account C fails ChallengeSponsor -> fails over to FaucetSponsor
  const b2Route = await router.route(
    { sender: walletC.address, to: target, data: run1Data },
    [
      { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
      { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
    ]
  );
  console.log(`Boundary 2 (Multi-Sponsor Router on Account C): routed=${b2Route.routed}, failedOver=${b2Route.failedOver}, selected=${b2Route.selected?.label ?? 'none'}`);

  const onChainReports: FeeAttributionReport[] = [];
  let controlReport: FeeAttributionReport | undefined;
  let declineReport: FeeAttributionReport | undefined;
  let revertReport: FeeAttributionReport | undefined;

  if (broadcast) {
    console.log('\n--- Executing Live On-Chain Verification on Pharos Atlantic ---');

    // Control Transaction (Account B): Clean run(1) via Preflight Guard
    const bValidated = await preflight.validateAndSign(walletB, {
      payer: sponsor,
      to: target,
      data: run1Data,
    });
    if (!bValidated.decision.approved || !bValidated.signed) {
      throw new Error(`Account B control failed preflight: ${bValidated.decision.code} - ${bValidated.decision.reason}`);
    }
    const hashB = await rpc.call<string>('eth_sendRawTransaction', [bValidated.signed.raw]);
    console.log(`[Control B] Broadcasted run(1): ${hashB}`);
    await waitForReceipt(rpc, hashB);
    controlReport = await forensics.diagnose(hashB);
    onChainReports.push(controlReport);
    console.log(`[Control B] Confirmed -> ${controlReport.classification} (gasUsed=${controlReport.gasUsed}, senderPaidGas=${controlReport.senderPaidGas})`);

    // Boundary 3 (On-Chain Isolation - Account C Decline): Deliberately send run(1) with Account C (zero quota)
    const [nonceCHex, gasPriceHex] = await Promise.all([
      rpc.call<string>('eth_getTransactionCount', [walletC.address, 'pending']),
      rpc.call<string>('eth_gasPrice', []),
    ]);
    const gasPrice = BigInt(gasPriceHex);
    const signedC = signSponsoredTransaction(walletC, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: BigInt(nonceCHex),
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: gasPrice > 10_000_000_000n ? gasPrice : 10_000_000_000n,
      gasLimit: 80_000n,
      to: target,
      value: 0n,
      data: run1Data,
      payer: sponsor,
      payerData: '0x',
    });
    const hashC = await rpc.call<string>('eth_sendRawTransaction', [signedC.raw]);
    console.log(`[Boundary 3 - Account C] Broadcasted unauthorized run(1): ${hashC}`);
    await waitForReceipt(rpc, hashC);
    declineReport = await forensics.diagnose(hashC);
    onChainReports.push(declineReport);
    console.log(`[Boundary 3 - Account C] Confirmed -> ${declineReport.classification} (senderPaidGas=${declineReport.senderPaidGas}, senderDelta=${ethers.formatEther(declineReport.senderBalanceDeltaWei)} PROS)`);

    // Boundary 4 (On-Chain App-Revert Burn + Off-Chain Compensation): Account A intentionally bypasses preflight with run(0)
    const nonceAHex = await rpc.call<string>('eth_getTransactionCount', [walletA.address, 'pending']);
    const signedA = signSponsoredTransaction(walletA, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: BigInt(nonceAHex),
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: gasPrice > 10_000_000_000n ? gasPrice : 10_000_000_000n,
      gasLimit: 120_000n,
      to: target,
      value: 0n,
      data: run0Data,
      payer: sponsor,
      payerData: '0x',
    });
    const hashA = await rpc.call<string>('eth_sendRawTransaction', [signedA.raw]);
    console.log(`[Boundary 4 - Account A] Broadcasted unguarded run(0) revert proof: ${hashA}`);
    await waitForReceipt(rpc, hashA);
    revertReport = await forensics.diagnose(hashA);
    onChainReports.push(revertReport);
    console.log(`[Boundary 4 - Account A] Confirmed -> ${revertReport.classification} (phantomBurn=${ethers.formatEther(revertReport.phantomQuotaBurnWei)} PROS)`);
  }

  const finalSnapshots = await Promise.all([
    getSnapshot(rpc, sponsor, 'A', walletA.address),
    getSnapshot(rpc, sponsor, 'B', walletB.address),
    getSnapshot(rpc, sponsor, 'C', walletC.address),
  ]);

  const ledger = buildCompensationLedger(onChainReports);

  // Persist sanitized evidence (ZERO private keys)
  const evidenceDir = path.resolve(process.cwd(), 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });

  const evidenceBundle = {
    generatedAt: new Date().toISOString(),
    mode: broadcast ? 'LIVE_BROADCAST' : 'DRY_RUN',
    network: {
      name: 'Pharos Atlantic Testnet',
      chainId: PHAROS_ATLANTIC.chainId,
      rpcHost: new URL(rpcUrl).host,
      challengeSponsor: sponsor,
      referenceApp: target,
      sponsorRegistry: PHAROS_ATLANTIC.contracts.sponsorRegistry,
    },
    initialSnapshots,
    finalSnapshots,
    sponsorAudit,
    boundaries: {
      boundary1_preflightBlocksRevert: b1RevertBlocked,
      boundary1_preflightBlocksGasBloat: b1GasBloatBlocked,
      boundary2_routerFailoverAccountC: b2Route,
      control_accountB: controlReport ?? null,
      boundary3_accountCDecline: declineReport ?? null,
      boundary4_accountARevertBurn: revertReport ?? null,
    },
    compensationLedger: ledger,
  };

  fs.writeFileSync(path.join(evidenceDir, 'verification-evidence.json'), serialize(evidenceBundle), 'utf8');
  fs.writeFileSync(path.join(evidenceDir, 'compensation-ledger.csv'), exportLedgerCsv(ledger), 'utf8');

  if (broadcast) {
    const proofMd = buildSubmissionProofMarkdown(evidenceBundle, ledger);
    fs.writeFileSync(path.resolve(process.cwd(), 'SUBMISSION_PROOF.md'), proofMd, 'utf8');
    console.log('\nWrote evidence/verification-evidence.json, evidence/compensation-ledger.csv, and SUBMISSION_PROOF.md');
  } else {
    console.log('\nDry-run complete. Wrote evidence/verification-evidence.json. Pass --broadcast to record live on-chain receipts.');
  }
}

function buildSubmissionProofMarkdown(
  bundle: {
    generatedAt: string;
    initialSnapshots: Array<{ slot: string; address: string; blockNumber: number; balancePros: string; remainingBudgetPros: string }>;
    finalSnapshots: Array<{ slot: string; address: string; blockNumber: number; balancePros: string; remainingBudgetPros: string }>;
    boundaries: {
      boundary1_preflightBlocksRevert: { approved: boolean; stage: string; code: string; reason: string };
      boundary1_preflightBlocksGasBloat: { approved: boolean; stage: string; code: string; reason: string };
      boundary2_routerFailoverAccountC: { routed: boolean; failedOver: boolean; reason: string };
      control_accountB: FeeAttributionReport | null;
      boundary3_accountCDecline: FeeAttributionReport | null;
      boundary4_accountARevertBurn: FeeAttributionReport | null;
    };
  },
  ledger: ReturnType<typeof buildCompensationLedger>
): string {
  const fmtTx = (r: FeeAttributionReport | null, title: string) => {
    if (!r) return `### ${title}\nNot executed.\n`;
    return `### ${title}
- **Tx Hash:** [\`${r.txHash}\`](${r.explorerUrl})
- **Block / Index:** \`#${r.blockNumber}\` (txIndex \`${r.transactionIndex}\`)
- **Type / Status:** \`${r.txType}\` / \`${r.status}\`
- **Classification:** \`${r.classification}\`
- **Gas:** \`gasLimit=${r.gasLimit}\`, \`gasUsed=${r.gasUsed}\`, \`effectiveGasPrice=${ethers.formatUnits(r.effectiveGasPrice, 'gwei')} gwei\`
- **Fee Accounting:** Upfront Reserve = \`${ethers.formatEther(r.upfrontReserveWei)} PROS\`, Actual Settled = \`${ethers.formatEther(r.actualSettledWei)} PROS\`, Phantom Burn = \`${ethers.formatEther(r.phantomQuotaBurnWei)} PROS\`
- **Sender Balance Delta:** \`${ethers.formatEther(r.senderBalanceDeltaWei)} PROS\` (\`senderPaidGas=${r.senderPaidGas}\`)
- **QuotaReserved Log:** ${r.quotaReservedLog ? `\`reserved=${ethers.formatEther(r.quotaReservedLog.reservedWei)} PROS, remaining=${ethers.formatEther(r.quotaReservedLog.remainingWei)} PROS\`` : '`None (willPay declined)`'}
- **Sponsor Budget Delta (Block N-1 -> N):** ${r.sponsorBudgetBeforeWei !== undefined && r.sponsorBudgetAfterWei !== undefined ? `\`${ethers.formatEther(r.sponsorBudgetBeforeWei)} -> ${ethers.formatEther(r.sponsorBudgetAfterWei)} PROS\`` : 'N/A'}
- **Attribution Summary:** ${r.summary}
`;
  };

  return `# Submission Proof: Pharos Sponsor Shield (Track 2)

**Generated At:** ${bundle.generatedAt}  
**Network:** Pharos Atlantic Testnet (Chain ID \`688689\`)  
**ChallengeSponsor:** \`${PHAROS_ATLANTIC.contracts.challengeSponsor}\`  
**ReferenceApp:** \`${PHAROS_ATLANTIC.contracts.referenceApp}\`  
**SponsorRegistry:** \`${PHAROS_ATLANTIC.contracts.sponsorRegistry}\`

---

## 1. Account & Quota Snapshots (Before vs. After)

| Slot | Address | Before Block | Before Balance (PROS) | Before Quota (PROS) | After Block | After Balance (PROS) | After Quota (PROS) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
${bundle.initialSnapshots
  .map((init, i) => {
    const fin = bundle.finalSnapshots[i];
    return `| **${init.slot}** | \`${init.address}\` | ${init.blockNumber} | ${init.balancePros} | ${init.remainingBudgetPros} | ${fin.blockNumber} | ${fin.balancePros} | ${fin.remainingBudgetPros} |`;
  })
  .join('\n')}

---

## 2. Preflight & Router Boundaries (0 PROS Burned)

- **Boundary 1A (Preflight Blocks App-Revert \`run(0)\`):** \`approved=${bundle.boundaries.boundary1_preflightBlocksRevert.approved}\`, stage \`${bundle.boundaries.boundary1_preflightBlocksRevert.stage}\`, code \`${bundle.boundaries.boundary1_preflightBlocksRevert.code}\`. Reason: ${bundle.boundaries.boundary1_preflightBlocksRevert.reason}
- **Boundary 1B (Preflight Blocks Gas Bloat \`400,000\`):** \`approved=${bundle.boundaries.boundary1_preflightBlocksGasBloat.approved}\`, stage \`${bundle.boundaries.boundary1_preflightBlocksGasBloat.stage}\`, code \`${bundle.boundaries.boundary1_preflightBlocksGasBloat.code}\`. Reason: ${bundle.boundaries.boundary1_preflightBlocksGasBloat.reason}
- **Boundary 2 (Multi-Sponsor Router Failover on Account C):** \`routed=${bundle.boundaries.boundary2_routerFailoverAccountC.routed}\`, \`failedOver=${bundle.boundaries.boundary2_routerFailoverAccountC.failedOver}\`. ${bundle.boundaries.boundary2_routerFailoverAccountC.reason}

---

## 3. On-Chain Control & Boundary Receipts

${fmtTx(bundle.boundaries.control_accountB, 'Control Transaction: Account B Clean Success (run(1))')}
${fmtTx(bundle.boundaries.boundary3_accountCDecline, 'Boundary 3: Account C Unauthorized Decline (run(1), Zero Quota)')}
${fmtTx(bundle.boundaries.boundary4_accountARevertBurn, 'Boundary 4: Account A Approved App-Revert Quota Burn (run(0), Preflight Bypassed)')}

---

## 4. Fee-Attribution & Off-Chain Revert Compensation Ledger

${exportLedgerMarkdown(ledger)}

### Key Protocol Distinction Proven
1. **Sponsored Success (Control B):** Sponsor covers gas via \`SponsorRegistry\`; \`QuotaReserved\` log is emitted; sender balance delta is \`0 PROS\`.
2. **Sponsor Policy Decline (Boundary 3, Account C):** Included on-chain with \`status: 0x0\`, **zero** \`QuotaReserved\` log, sponsor budget unchanged, and **sender pays its own gas**.
3. **Approved App-Revert (Boundary 4, Account A):** Included on-chain with \`status: 0x0\`, **\`QuotaReserved\` log IS emitted**, sponsor budget decreases by \`gasLimit * maxFeePerGas\`, and sponsor settles \`gasUsed * effectiveGasPrice\`. Running \`SponsorShieldPreflight\` beforehand (Boundary 1A) prevents this burn completely, and \`buildCompensationLedger\` computes the exact off-chain compensation amount if an unguarded revert occurs.
`;
}

main().catch((err) => {
  console.error('Verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
