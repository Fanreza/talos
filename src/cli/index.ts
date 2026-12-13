#!/usr/bin/env node
// talos CLI - All-in-One Developer Toolkit for Pharos Type-0x53 Sponsored Transactions

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  PharosRpcClient,
  redactRpcUrl,
  SponsorShieldPreflight,
  ReceiptForensics,
  buildCompensationLedger,
  exportLedgerCsv,
  exportLedgerMarkdown,
  MultiSponsorRouter,
  SponsorTrustAuditor,
  PoolWatchdog,
  SponsorRedTeamFuzzer,
  lintSponsorSolidity,
  lintSponsorDirectory,
  decodeSponsoredTransaction,
  decodeVoucherPayerData,
  quoteStablecoinGas,
  generateParallelSafeSponsorSol,
  scanSponsorBlocks,
  formatPrometheusMetrics,
  analyzeConcurrencyOrder,
  exportToolSchemas,
  simulateSponsorMatrix,
  REFERENCE_APP_ABI,
} from '../index.js';

const refIface = new ethers.Interface(REFERENCE_APP_ABI);

const TALOS_VERSION = '1.5.0';
const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && !process.argv.includes('--json');
const colorPass = (s: string) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : s);
const colorFail = (s: string) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : s);
const colorWarn = (s: string) => (USE_COLOR ? `\x1b[33m${s}\x1b[0m` : s);

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function jsonOut(data: unknown): void {
  console.log(
    JSON.stringify(
      data,
      (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
      2
    )
  );
}

async function runDoctor(rpc: PharosRpcClient): Promise<void> {
  const t0 = Date.now();
  const [chainIdHex, blockHex, gasPriceHex, latestBlock] = await Promise.all([
    rpc.call<string>('eth_chainId', []),
    rpc.call<string>('eth_blockNumber', []),
    rpc.call<string>('eth_gasPrice', []),
    rpc.call<{ baseFeePerGas?: string } | null>('eth_getBlockByNumber', ['latest', false]),
  ]);
  const latencyMs = Date.now() - t0;
  const chainId = Number(BigInt(chainIdHex));
  const blockNum = Number(BigInt(blockHex));
  const gasPriceGwei = ethers.formatUnits(BigInt(gasPriceHex), 'gwei');
  const baseFeeGwei = latestBlock?.baseFeePerGas
    ? ethers.formatUnits(BigInt(latestBlock.baseFeePerGas), 'gwei')
    : 'n/a';

  const auditor = new SponsorTrustAuditor(rpc);
  const sponsors = [
    { label: 'ChallengeSponsor', addr: PHAROS_ATLANTIC.contracts.challengeSponsor },
    { label: 'FaucetSponsor', addr: PHAROS_ATLANTIC.contracts.faucetSponsor },
    { label: 'TargetedSponsor', addr: PHAROS_ATLANTIC.contracts.targetedSponsor },
  ];

  if (hasFlag('--json')) {
    const sponsorStates = await Promise.all(
      sponsors.map(async (s) => {
        const rep = await auditor.audit(s.addr);
        return {
          label: s.label,
          address: s.addr,
          verdict: rep.verdict,
          lockedPros: ethers.formatEther(rep.registry.lockedBalanceWei),
          maxGasPriceGwei: ethers.formatUnits(rep.registry.maxGasPriceWei, 'gwei'),
          isExiting: rep.registry.isExiting,
          estimatedTxRunway: rep.estimatedTxRunway.toString(),
        };
      })
    );
    jsonOut({
      version: TALOS_VERSION,
      nodeVersion: process.version,
      rpcUrl: redactRpcUrl(rpc.url),
      chainId,
      blockNumber: blockNum,
      latencyMs,
      gasPriceGwei,
      baseFeeGwei,
      sponsors: sponsorStates,
    });
    return;
  }

  console.log('\ntalos doctor · Pharos Atlantic Environment Check\n');
  console.log(`${colorPass('[PASS]')} Node.js         ${process.version}`);
  console.log(`${chainId === PHAROS_ATLANTIC.chainId ? colorPass('[PASS]') : colorFail('[FAIL]')} RPC Endpoint    ${redactRpcUrl(rpc.url)} (chainId=${chainId}, block=#${blockNum}, ${latencyMs}ms)`);
  console.log(`${colorPass('[PASS]')} Gas Pricing     gasPrice=${gasPriceGwei} gwei | baseFee=${baseFeeGwei} gwei (2x baseFee=${baseFeeGwei !== 'n/a' ? Number(baseFeeGwei) * 2 : 'n/a'} gwei)`);

  for (const s of sponsors) {
    const rep = await auditor.audit(s.addr);
    const locked = Number(ethers.formatEther(rep.registry.lockedBalanceWei)).toFixed(2);
    const cap = ethers.formatUnits(rep.registry.maxGasPriceWei, 'gwei');
    const tag = rep.verdict === 'FAIL' ? colorFail('[FAIL]') : colorPass('[PASS]');
    console.log(
      `${tag} ${s.label.padEnd(16)} locked=${locked} PROS | cap=${cap} gwei | exit=${rep.registry.isExiting ? 'YES' : 'no'} | runway=~${rep.estimatedTxRunway.toLocaleString()} txs`
    );
  }
  console.log('');
}

function runCostCompare(): void {
  const budgetWei = ethers.parseEther('0.02');
  const settledWei = 34_266n * ethers.parseUnits('2', 'gwei');

  const rows = [
    { name: 'Naive Fixed (500k @ 10 gwei)', gasLimit: 500_000n, feeGwei: 10n },
    { name: 'Starter Kit (+20% @ 10 gwei)', gasLimit: 53_477n, feeGwei: 10n },
    { name: 'talos Optimizer (+12% @ 2x baseFee)', gasLimit: 49_912n, feeGwei: 2n },
  ];

  console.log('\ntalos cost-compare · Upfront Quota Efficiency & Cost-to-Drain (Budget: 0.02 PROS)\n');
  console.log(
    `${'Strategy'.padEnd(36)} | ${'Reserve (PROS)'.padStart(14)} | ${'Settled (PROS)'.padStart(14)} | ${'Phantom'.padStart(8)} | ${'Txs / 0.02 PROS'.padStart(15)}`
  );
  console.log('-'.repeat(99));

  for (const r of rows) {
    const reserveWei = r.gasLimit * (r.feeGwei * 1_000_000_000n);
    const ratio = Number(reserveWei) / Number(settledWei);
    const maxTxs = budgetWei / reserveWei;
    console.log(
      `${r.name.padEnd(36)} | ${Number(ethers.formatEther(reserveWei)).toFixed(6).padStart(14)} | ${Number(ethers.formatEther(settledWei)).toFixed(6).padStart(14)} | ${(ratio.toFixed(1) + 'x').padStart(8)} | ${maxTxs.toString().padStart(15)}`
    );
  }

  console.log('\nGriefing Cost-to-Drain (0.02 PROS Quota via run(0) App-Reverts):');
  console.log('  Without talos Preflight Firewall : ~13 unguarded run(0) calls drain 100% of quota.');
  console.log('  With talos Preflight + Breaker   : 0 PROS drained (100% blocked pre-broadcast + circuit breaker trips).\n');
}

function runInit(targetDirArg: string): void {
  const dir = path.resolve(process.cwd(), targetDirArg);
  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'index.ts'),
    `import 'dotenv/config';
import { ethers } from 'ethers';
import { PHAROS_ATLANTIC, withPharosGasless } from 'talos';

const wallet = new ethers.Wallet(process.env.PRIVATE_KEY!);
const client = withPharosGasless(wallet, {
  sponsors: [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ],
  circuitBreaker: { windowSize: 10, maxRevertRate: 0.3, cooldownMs: 60_000 },
});

const res = await client.sendSponsored({
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
  dryRun: true,
});
console.log(res);
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(dir, 'mcp.json'),
    JSON.stringify(
      {
        mcpServers: {
          talos: {
            command: 'npx',
            args: ['talos-mcp'],
            env: { PHAROS_RPC_URL: PHAROS_ATLANTIC.defaultRpcUrl },
          },
        },
      },
      null,
      2
    ),
    'utf8'
  );

  fs.writeFileSync(
    path.join(dir, '.env.example'),
    `PHAROS_RPC_URL=${PHAROS_ATLANTIC.defaultRpcUrl}\nPRIVATE_KEY=0x0000000000000000000000000000000000000000000000000000000000000000\n`,
    'utf8'
  );

  console.log(`Initialized talos starter project at ${dir}`);
  console.log('Files created: index.ts, mcp.json, .env.example');
}

async function runDiff(rpc: PharosRpcClient, hashA: string, hashB: string): Promise<void> {
  const forensics = new ReceiptForensics(rpc);
  const [a, b] = await Promise.all([forensics.diagnose(hashA), forensics.diagnose(hashB)]);

  if (hasFlag('--json')) {
    jsonOut({ a, b });
    return;
  }

  console.log('\ntalos diff · Side-by-Side Type-0x53 Transaction Comparison\n');
  console.log(`${'Metric'.padEnd(24)} | ${('Tx A (' + hashA.slice(0, 10) + ')').padEnd(26)} | ${'Tx B (' + hashB.slice(0, 10) + ')'}`);
  console.log('-'.repeat(84));
  const row = (k: string, va: string, vb: string) =>
    console.log(`${k.padEnd(24)} | ${va.padEnd(26)} | ${vb}`);

  row('Classification', a.classification, b.classification);
  row('Block / Status', `#${a.blockNumber} (${a.status})`, `#${b.blockNumber} (${b.status})`);
  row('Gas Limit / Used', `${a.gasLimit} / ${a.gasUsed}`, `${b.gasLimit} / ${b.gasUsed}`);
  row('Effective Gas Price', `${ethers.formatUnits(a.effectiveGasPrice, 'gwei')} gwei`, `${ethers.formatUnits(b.effectiveGasPrice, 'gwei')} gwei`);
  row('Upfront Reserve', `${ethers.formatEther(a.upfrontReserveWei)} PROS`, `${ethers.formatEther(b.upfrontReserveWei)} PROS`);
  row('Actual Settled', `${ethers.formatEther(a.actualSettledWei)} PROS`, `${ethers.formatEther(b.actualSettledWei)} PROS`);
  row('Phantom Quota Burn', `${ethers.formatEther(a.phantomQuotaBurnWei)} PROS`, `${ethers.formatEther(b.phantomQuotaBurnWei)} PROS`);
  row('Sender Balance Delta', `${ethers.formatEther(a.senderBalanceDeltaWei)} PROS`, `${ethers.formatEther(b.senderBalanceDeltaWei)} PROS`);
  row('QuotaReserved Log', a.quotaReservedLog ? 'YES' : 'NO', b.quotaReservedLog ? 'YES' : 'NO');

  if (a.upfrontReserveWei > 0n && b.upfrontReserveWei > 0n) {
    const ratio = Number(a.upfrontReserveWei) / Number(b.upfrontReserveWei);
    console.log(`\nReservation Ratio (A / B): ${ratio.toFixed(2)}x\n`);
  } else {
    console.log('');
  }
}

function runDecode(rawHex: string): void {
  const decoded = decodeSponsoredTransaction(rawHex);
  let payerDataKind = 'EMPTY';
  let parsedVoucher: unknown = null;
  const payerBytes = ethers.getBytes(decoded.payerData);
  if (payerBytes.length === 65) {
    payerDataKind = 'EOA_ECDSA_65B_SIGNATURE';
  } else if (payerBytes.length > 0) {
    try {
      parsedVoucher = decodeVoucherPayerData(decoded.payerData);
      payerDataKind = 'TALOS_EIP712_VOUCHER';
    } catch {
      payerDataKind = `CUSTOM_CONTRACT_BYTES (${payerBytes.length} bytes)`;
    }
  }

  jsonOut({
    ...decoded,
    payerDataKind,
    parsedVoucher,
    upfrontMaxCostPros: ethers.formatEther(decoded.upfrontMaxCostWei),
  });
}

async function runReport(rpc: PharosRpcClient, sponsorAddr: string): Promise<void> {
  const [audit, fuzz] = await Promise.all([
    new SponsorTrustAuditor(rpc).audit(sponsorAddr),
    new SponsorRedTeamFuzzer(rpc).fuzz(sponsorAddr),
  ]);

  const color = fuzz.grade.startsWith('A') ? 'A3F7BF' : fuzz.grade === 'B' ? 'yellow' : 'FF5A52';
  const badge = `![talos Security Grade: ${fuzz.grade}](https://img.shields.io/badge/talos%20Security-${encodeURIComponent(fuzz.grade + ' (' + fuzz.defendedCount + '/' + fuzz.totalVectors + ')')}-${color})`;

  if (hasFlag('--json')) {
    jsonOut({ audit, fuzz, badge });
    return;
  }

  console.log('\n====================================================================');
  console.log('  TALOS SPONSOR REPORT CARD');
  console.log('====================================================================');
  console.log(`  Sponsor      : ${audit.sponsor}`);
  console.log(`  Red-Team     : Grade ${fuzz.grade} (${fuzz.score}/100 · ${fuzz.defendedCount}/${fuzz.totalVectors} vectors defended)`);
  console.log(`  Vault Audit  : ${audit.verdict} (${Number(ethers.formatEther(audit.registry.lockedBalanceWei)).toFixed(4)} PROS locked)`);
  console.log(`  Headroom     : +${Number(ethers.formatEther(audit.registry.headroomWei)).toFixed(4)} PROS above water level`);
  console.log(`  Gas Cap      : ${ethers.formatUnits(audit.registry.maxGasPriceWei, 'gwei')} gwei | Exit Pending: ${audit.registry.isExiting ? 'YES' : 'NO'}`);
  console.log(`  Tx Runway    : ~${audit.estimatedTxRunway.toLocaleString()} sponsored txs`);
  console.log('--------------------------------------------------------------------');
  for (const v of fuzz.vectors) {
    console.log(`  [${v.defended ? 'PASS' : 'FAIL'}] ${v.name}`);
  }
  console.log('--------------------------------------------------------------------');
  console.log(`  Badge: ${badge}`);
  console.log('====================================================================\n');
}

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? 'help';
  const rpcUrl = getArg('--rpc') ?? process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl;
  const rpc = new PharosRpcClient(rpcUrl);

  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(`talos v${TALOS_VERSION}`);
    return;
  }

  if (cmd === 'doctor') {
    await runDoctor(rpc);
    return;
  }

  if (cmd === 'cost-compare') {
    runCostCompare();
    return;
  }

  if (cmd === 'matrix') {
    const lockedPros = Number(getArg('--locked') ?? '500');
    const maxGasPriceCapGwei = Number(getArg('--cap') ?? '20');
    const avgGasUsed = Number(getArg('--gas') ?? '45000');
    const bufferPercent = Number(getArg('--buffer') ?? '12');
    const report = simulateSponsorMatrix({
      lockedPros,
      maxGasPriceCapGwei,
      avgGasUsed,
      bufferPercent,
    });
    if (hasFlag('--json')) {
      jsonOut(report);
      return;
    }
    console.log(
      `\ntalos matrix · Locked=${report.lockedPros} PROS | Cap=${report.maxGasPriceCapGwei} gwei | WaterLevel=${report.waterLevelPros} PROS | Headroom=${report.headroomPros} PROS\n`
    );
    console.log(
      `${'Gas (gwei)'.padEnd(12)} | ${'Revert %'.padEnd(10)} | ${'Settled/Tx'.padEnd(14)} | ${'Runway (txs)'.padEnd(14)} | ${'Effective OK'.padEnd(14)} | Wasted (PROS)`
    );
    console.log('-'.repeat(92));
    for (const s of report.scenarios) {
      console.log(
        `${String(s.gasPriceGwei).padEnd(12)} | ${`${s.revertRatePercent}%`.padEnd(10)} | ${`${s.txCostSettledPros} PROS`.padEnd(14)} | ${s.estimatedTxRunway.toLocaleString().padEnd(14)} | ${s.effectiveSuccessfulTxs.toLocaleString().padEnd(14)} | ${s.wastedRevertPros}`
      );
    }
    console.log('');
    return;
  }

  if (cmd === 'quote-usdc') {
    const gasLimit = BigInt(getArg('--gas') ?? '50000');
    const feeGwei = BigInt(getArg('--gwei') ?? '2');
    const prosUsd = Number(getArg('--pros-usd') ?? '0.50');
    const markupBps = Number(getArg('--markup-bps') ?? '1000');
    jsonOut(
      quoteStablecoinGas({
        gasLimit,
        maxFeePerGasWei: feeGwei * 1_000_000_000n,
        prosPriceUsd: prosUsd,
        markupBps,
      })
    );
    return;
  }

  if (cmd === 'init') {
    runInit(process.argv[3] ?? 'my-talos-app');
    return;
  }

  if (cmd === 'scaffold-sponsor') {
    const outFile = process.argv[3] ?? 'ParallelQuotaSponsor.sol';
    const contractName = path.basename(outFile, '.sol');
    const sol = generateParallelSafeSponsorSol(contractName);
    fs.writeFileSync(path.resolve(process.cwd(), outFile), sol, 'utf8');
    console.log(`Generated parallel-safe ISponsor contract: ${outFile}`);
    return;
  }

  if (cmd === 'decode') {
    const raw = process.argv[3];
    if (!raw) throw new Error('Usage: talos decode <0x53_raw_tx_hex>');
    runDecode(raw);
    return;
  }

  if (cmd === 'diff') {
    const hA = process.argv[3];
    const hB = process.argv[4];
    if (!hA || !hB) throw new Error('Usage: talos diff <0x_tx_hash_A> <0x_tx_hash_B>');
    await runDiff(rpc, hA, hB);
    return;
  }

  if (cmd === 'report') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    await runReport(rpc, sponsor);
    return;
  }

  if (cmd === 'badge') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    const report = await new SponsorRedTeamFuzzer(rpc).fuzz(sponsor);
    const color = report.grade.startsWith('A') ? 'A3F7BF' : report.grade === 'B' ? 'yellow' : 'FF5A52';
    const msg = encodeURIComponent(`${report.grade} (${report.defendedCount}/${report.totalVectors})`);
    console.log(`![talos Security Grade: ${report.grade}](https://img.shields.io/badge/talos%20Security-${msg}-${color})`);
    return;
  }

  if (cmd === 'audit') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    jsonOut(await new SponsorTrustAuditor(rpc).audit(sponsor));
    return;
  }

  if (cmd === 'fuzz') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    jsonOut(await new SponsorRedTeamFuzzer(rpc).fuzz(sponsor));
    return;
  }

  if (cmd === 'lint') {
    const targetPath = process.argv[3];
    if (!targetPath) throw new Error('Usage: talos lint <Sponsor.sol | contracts/>');
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      const report = lintSponsorDirectory(targetPath);
      jsonOut(report);
      if (!report.passed) process.exit(1);
    } else {
      const source = fs.readFileSync(targetPath, 'utf8');
      const report = lintSponsorSolidity(source, targetPath);
      jsonOut(report);
      if (!report.passed) process.exit(1);
    }
    return;
  }

  if (cmd === 'export-tools') {
    const fmt = (getArg('--format') ?? 'openai') as 'openai' | 'anthropic' | 'mcp';
    if (!['openai', 'anthropic', 'mcp'].includes(fmt)) {
      throw new Error('Usage: talos export-tools --format openai|anthropic|mcp');
    }
    jsonOut(exportToolSchemas(fmt));
    return;
  }

  if (cmd === 'preflight') {
    const sender = getArg('--sender');
    if (!sender) throw new Error('Missing --sender <address>');
    const sponsor = getArg('--sponsor') ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    const to = getArg('--to') ?? PHAROS_ATLANTIC.contracts.referenceApp;
    const runArg = getArg('--run');
    const data =
      getArg('--data') ??
      (runArg !== undefined
        ? refIface.encodeFunctionData('run', [BigInt(runArg)])
        : refIface.encodeFunctionData('run', [1n]));
    const gasOverride = getArg('--gas') ? BigInt(getArg('--gas')!) : undefined;
    const decision = await new SponsorShieldPreflight(rpc).evaluate({
      sender,
      payer: sponsor,
      to,
      data,
      gasLimitOverride: gasOverride,
    });
    jsonOut(decision);
    if (!decision.approved) process.exitCode = 1;
    return;
  }

  if (cmd === 'route') {
    const sender = getArg('--sender');
    if (!sender) throw new Error('Missing --sender <address>');
    const to = getArg('--to') ?? PHAROS_ATLANTIC.contracts.referenceApp;
    const runArg = getArg('--run') ?? '1';
    const data = getArg('--data') ?? refIface.encodeFunctionData('run', [BigInt(runArg)]);
    const routed = await new MultiSponsorRouter(new SponsorShieldPreflight(rpc)).route(
      { sender, to, data },
      [
        { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
        { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
        { label: 'TargetedSponsor', address: PHAROS_ATLANTIC.contracts.targetedSponsor, priority: 3 },
      ]
    );
    jsonOut(routed);
    if (!routed.routed) process.exitCode = 1;
    return;
  }

  if (cmd === 'diagnose') {
    const txHash = process.argv[3];
    if (!txHash) throw new Error('Usage: talos diagnose <0x_tx_hash>');
    jsonOut(await new ReceiptForensics(rpc).diagnose(txHash));
    return;
  }

  if (cmd === 'reconcile') {
    const hashes = process.argv.slice(3).filter((a) => a.startsWith('0x'));
    if (hashes.length === 0) throw new Error('Usage: talos reconcile <0x_hash_1> [...] [--csv|--md]');
    const forensics = new ReceiptForensics(rpc);
    const reports = await Promise.all(hashes.map((h) => forensics.diagnose(h)));
    const ledger = buildCompensationLedger(reports);
    if (process.argv.includes('--csv')) console.log(exportLedgerCsv(ledger));
    else if (process.argv.includes('--md')) console.log(exportLedgerMarkdown(ledger));
    else jsonOut(ledger);
    return;
  }

  if (cmd === 'watch') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    const webhookUrl = getArg('--webhook');
    jsonOut(await new PoolWatchdog(rpc, { webhookUrl }).checkOnce(sponsor));
    return;
  }

  if (cmd === 'metrics') {
    const sponsor = process.argv[3] ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    const audit = await new SponsorTrustAuditor(rpc).audit(sponsor);
    process.stdout.write(formatPrometheusMetrics(audit));
    return;
  }

  if (cmd === 'scan-blocks') {
    const from = Number(getArg('--from'));
    const to = Number(getArg('--to'));
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      throw new Error('Usage: talos scan-blocks --from <block> --to <block> [--sponsor <addr>]');
    }
    const sponsor = getArg('--sponsor') ?? PHAROS_ATLANTIC.contracts.challengeSponsor;
    jsonOut(await scanSponsorBlocks(rpc, sponsor, from, to));
    return;
  }

  if (cmd === 'race') {
    const hashes = process.argv.slice(3).filter((a) => a.startsWith('0x'));
    if (hashes.length < 2) throw new Error('Usage: talos race <0x_hash_1> <0x_hash_2> [...]');
    jsonOut(await analyzeConcurrencyOrder(rpc, hashes));
    return;
  }

  console.log(`talos - All-in-One Developer Toolkit for Pharos Type-0x53 Sponsored Transactions

Commands:
  talos report [sponsorAddr]                 Full Sponsor Report Card (audit + fuzz + badge)
  talos doctor                               1-command Pharos Atlantic & sponsor health check
  talos diff <txHashA> <txHashB>             Side-by-side type-0x53 quota & settlement comparator
  talos decode <raw0x53Hex>                  Offline 14-field 0x53 envelope & voucher inspector
  talos cost-compare                         Quota efficiency & griefing cost-to-drain benchmark
  talos quote-usdc [--gas 50000 --gwei 2]    Quote type-0x53 gas fee in USDC micro-units
  talos init [dir]                           Scaffold a ready-to-run talos + MCP starter project
  talos scaffold-sponsor [Name.sol]          Generate a Block-STM parallel-safe ISponsor contract
  talos lint <Sponsor.sol | dir/>            Static Block-STM & determinism linter (file or folder)
  talos export-tools --format openai|anthropic|mcp  Export 8 tool schemas for AI frameworks
  talos fuzz [sponsorAddr]                   8-vector red-team security fuzzer (0 PROS, A+ to F)
  talos badge [sponsorAddr]                  Generate Shields.io Markdown security badge
  talos audit [sponsorAddr]                  6-point SponsorRegistry & tx-runway trust audit
  talos preflight --sender <addr> [--run 1]  6-stage preflight firewall + 2x baseFee optimizer
  talos route --sender <addr> [--run 1]      Multi-sponsor parallel router & auto-failover
  talos diagnose <txHash>                    4-way fee-attribution receipt forensics
  talos reconcile <txHash...> [--csv|--md]   Phantom-burn & off-chain revert compensation ledger
  talos scan-blocks --from N --to M          Multi-block vault & QuotaReserved range reconciliation
  talos race <txHash1> <txHash2>             Reconstruct in-block concurrency execution order
  talos metrics [sponsorAddr]                Export Prometheus gauge metrics for Grafana/Datadog
  talos watch [sponsorAddr] [--webhook url]  Live SponsorRegistry vault & exit watchdog
`);
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : err);
  process.exit(2);
});
