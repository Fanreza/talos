# API Reference: `talos`

Complete developer reference for every exported function, class, CLI command, middleware, and MCP tool in `talos`.

```ts
import {
  // 1-Line Client Adapter
  withPharosGasless,
  PharosGaslessClient,

  // 0x53 Codec & Signer
  signSponsoredTransaction,
  decodeSponsoredTransaction,
  computeSenderDigest,
  computeEoaPayerDigest,
  rlpUint,
  rlpSignatureScalar,

  // Preflight, Routing & Circuit Breaker
  SponsorShieldPreflight,
  MultiSponsorRouter,
  GaslessCircuitBreaker,

  // EIP-712 Off-Chain VoucherKit (payerData)
  createDefaultVoucherDomain,
  signGaslessVoucher,
  verifyGaslessVoucher,
  encodeVoucherPayerData,
  decodeVoucherPayerData,

  // Security & Operations
  lintSponsorSolidity,
  SponsorRedTeamFuzzer,
  SponsorTrustAuditor,
  PoolWatchdog,
  SponsorRegistryReader,

  // Forensics & Off-Chain Revert Compensation
  ReceiptForensics,
  decodePreInclusionRpcError,
  buildCompensationLedger,
  exportLedgerCsv,
  exportLedgerMarkdown,

  // RPC & Offline Replay
  PharosRpcClient,
  MultiRpcClient,
  CachingRpcClient,

  // Lifecycle, Vault Admin, Policy & Scaffold
  SponsoredNonceManager,
  replaceSponsoredTx,
  waitForSponsoredReceipt,
  SponsorVaultManager,
  loadPolicyFile,
  createDeclarativePolicyHook,
  generateParallelSafeSponsorSol,

  // Relayer Middleware
  createSponsorGuardMiddleware,

  // AI Payments, Stablecoin Quoter & Agent Guardrails
  prepareX402GaslessPayment,
  encodeX402TransferCalldata,
  quoteStablecoinGas,
  AgentSpendPolicy,

  // Network Constants & ABIs
  PHAROS_ATLANTIC,
} from 'talos';
```

---

## 1. 1-Line Gasless Client (`withPharosGasless`)

Wraps an `ethers.Wallet` with 6-stage preflight, `2x baseFee` gas sizing, multi-sponsor auto-failover, circuit-breaker protection, and `0x53` signing.

```ts
const client = withPharosGasless(wallet, {
  rpcUrl: PHAROS_ATLANTIC.defaultRpcUrl,
  sponsors: [
    { label: 'Primary', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'Backup', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ],
  circuitBreaker: { windowSize: 10, maxRevertRate: 0.3, cooldownMs: 60_000 },
});

const result = await client.sendSponsored({
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
  dryRun: false, // set true to preview & sign without broadcasting
});
```

**Returns `SendSponsoredResult`:**
- `status`: `'DRY_RUN_READY' | 'BROADCASTED' | 'BLOCKED_CIRCUIT_OPEN' | 'BLOCKED_PREFLIGHT'`
- `route`: Selected sponsor + rejection trail of skipped sponsors
- `signed`: `{ raw, hash, sender, payer, payerData }`
- `txHash` & `explorerUrl` (when broadcasted)

---

## 2. Type `0x53` RLP Codec & Signer

Low-level EIP-2718 type-`0x53` 14-field codec (anchored to the official `sponsored_transaction.md` EIP test vector).

| Function | Signature | Description |
| :--- | :--- | :--- |
| `signSponsoredTransaction` | `(wallet, tx: SponsoredTxParams) => SignedSponsoredTx` | Signs a 14-field `0x53` tx with canonical RLP scalar stripping (`r`/`s`). Rejects zero `payer`. |
| `decodeSponsoredTransaction` | `(rawHex: string) => DecodedSponsoredTx` | Decodes raw `0x53` hex, recovers cryptographic `sender`, and computes `upfrontMaxCostWei`. Fails closed on wrong prefix or field count. |
| `computeSenderDigest` | `(tx: SponsoredTxParams) => string` | Computes `keccak256(0x53 \|\| rlp(11 fields))`. |
| `computeEoaPayerDigest` | `(params) => string` | Computes `keccak256(0x53 \|\| 0x00 \|\| rlp(6 fields))` for EOA payers. |
| `rlpUint` / `rlpSignatureScalar` | `(value) => string` | Minimal canonical RLP integer encoding (`0 -> '0x'`, strips leading `0x00`). |

---

## 3. 6-Stage Preflight Firewall (`SponsorShieldPreflight`)

Runs 6 deterministic checks before signing to stop app-level reverts and gas-limit bloat from draining sponsor quotas.

```ts
const rpc = new PharosRpcClient(PHAROS_ATLANTIC.defaultRpcUrl);
const preflight = new SponsorShieldPreflight(rpc, {
  gasBufferPercent: 12,
  maxAllowedGasLimit: 300_000n,
  policyHook: async (req) => ({ allowed: true }), // optional KYC/rate-limit webhook
});

// Dry-run evaluation
const decision = await preflight.evaluate({
  sender: '0x...',
  payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e9...',
});

// Evaluate and sign in one call
const { decision: d2, signed } = await preflight.validateAndSign(wallet, {
  payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e9...',
});
```

**Stages checked:** `SENDER_ACTIVATION` -> `REGISTRY_HEALTH` (`lockedBalanceOf`, water level, `withdrawalOf`, `maxGasPriceOf`) -> `ERC165_COMPLIANCE` -> `POLICY_CHECK` -> `GAS_OPTIMIZATION` (`2x baseFeePerGas`) -> `EXECUTION_SIMULATION`.

---

## 4. Multi-Sponsor Auto-Failover Router (`MultiSponsorRouter`)

Evaluates multiple candidate sponsors in parallel and automatically fails over when primary sponsors are exhausted, declining, or exiting.

```ts
const router = new MultiSponsorRouter(preflight);
const route = await router.route(
  { sender: '0x...', to: '0x...', data: '0x...' },
  [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ]
);
// route.routed, route.failedOver, route.selected, route.attempts
```

---

## 5. Gasless Circuit Breaker (`GaslessCircuitBreaker`)

Prevents frontend revert loops from draining sponsor vaults.

```ts
const cb = new GaslessCircuitBreaker({
  windowSize: 10,
  maxRevertRate: 0.3, // trips OPEN if >30% revert
  cooldownMs: 60_000,
  minSamples: 4,
});

const gate = cb.canExecute();      // { allowed, state: 'CLOSED' | 'OPEN' | 'HALF_OPEN', reason? }
cb.recordOutcome(true);            // record tx success or revert
cb.getSnapshot();                  // { state, windowSamples, revertsInWindow, revertRate, ... }
```

---

## 6. EIP-712 Off-Chain VoucherKit (`payerData`)

Mints and verifies single-use off-chain gasless tickets packed into `0x53` `payerData`.

```ts
const domain = createDefaultVoucherDomain(sponsorAddress);
const voucher = {
  sender: userAddress,
  target: targetContract,
  selector: '0xa444f5e9',
  maxGasLimit: 120_000n,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 300),
  nonce: 1n,
};

const signature = await signGaslessVoucher(backendSigner, domain, voucher);
const payerData = encodeVoucherPayerData(voucher, signature);

// Verify on relayer / backend
const decoded = decodeVoucherPayerData(payerData);
const check = verifyGaslessVoucher(domain, decoded.voucher, decoded.signature, backendSigner.address);
```

---

## 7. Static Block-STM Solidity Linter (`lintSponsorSolidity`)

Statically inspects any `willPay(PaymentContext)` Solidity contract before deployment against `SPONSOR_POLICY_NOTES.md`.

```ts
import fs from 'node:fs';
const report = lintSponsorSolidity(fs.readFileSync('MySponsor.sol', 'utf8'), 'MySponsor.sol');
// report.passed, report.grade ('A+' | 'B' | 'C' | 'F'), report.findings
```

**Rules enforced:** `MISSING_WILLPAY`, `NO_BLOCK_TIME_DEPENDENCY`, `NO_SELFDESTRUCT`, `REQUIRE_SENDER_MATCH`, `BLOCK_STM_SERIALIZATION_HAZARD`, `NO_EXTERNAL_CALLS`.

---

## 8. 8-Vector Red-Team Fuzzer (`SponsorRedTeamFuzzer`)

Executes 8 zero-cost dry-run attack vectors against any deployed `willPay` sponsor via `eth_call` and `SponsorRegistry`.

```ts
const fuzzer = new SponsorRedTeamFuzzer(rpc);
const report = await fuzzer.fuzz(PHAROS_ATLANTIC.contracts.challengeSponsor);
// report.grade ('A+' | 'A' | 'B' | 'C' | 'F'), report.score, report.defendedCount, report.vectors
```

---

## 9. Vault Trust Auditor & Live Watchdog (`SponsorTrustAuditor`, `PoolWatchdog`)

```ts
const auditor = new SponsorTrustAuditor(rpc);
const audit = await auditor.audit(PHAROS_ATLANTIC.contracts.challengeSponsor);
// audit.verdict ('PASS' | 'WARN' | 'FAIL'), audit.estimatedTxRunway, audit.checks

const watchdog = new PoolWatchdog(rpc, {
  alertHeadroomWei: ethers.parseEther('15'),
  webhookUrl: 'https://hooks.slack.com/services/...',
});
const alert = await watchdog.checkOnce(PHAROS_ATLANTIC.contracts.challengeSponsor);
```

---

## 10. 4-Way Receipt Forensics & Revert Compensation Ledger

```ts
const forensics = new ReceiptForensics(rpc);
const report = await forensics.diagnose('0x504cd21b...');
// report.classification: 'SPONSORED_SUCCESS' | 'APPROVED_TARGET_REVERTED' | 'SPONSOR_POLICY_DECLINED'

const rpcErr = decodePreInclusionRpcError('RPC error: TX_SPONSOR_BELOW_WATER_LEVEL');

const ledger = buildCompensationLedger([report]);
const csv = exportLedgerCsv(ledger);
const md = exportLedgerMarkdown(ledger);
```

---

## 11. Offline Replay RPC & Express Relayer Middleware

```ts
// Fail-closed offline replay cache
const recorder = new CachingRpcClient({ cacheDir: './rpc-cache', mode: 'record', inner: rpc });
const replayer = new CachingRpcClient({ cacheDir: './rpc-cache', mode: 'replay' });

// Drop-in HTTP / Express relayer middleware
app.post(
  '/relay',
  createSponsorGuardMiddleware({
    preflight,
    circuitBreaker: cb,
    candidates: [
      { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
      { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
    ],
  }),
  (req, res) => res.json({ approved: true, gasPlan: req.shieldPreflight?.gasPlan })
);
```

---

## 12. AI Payments (`x402 -> 0x53`), Stablecoin Quoter & AgentSpendPolicy

```ts
// 1. Autonomous AI Agent Guardrail (tx cap, spend cap, allowlist, kill-switch)
const policy = new AgentSpendPolicy({
  maxTxPerSession: 10,
  maxReserveWeiPerSession: ethers.parseEther('0.01'),
  allowedTargets: [PHAROS_ATLANTIC.contracts.rescueVault],
  allowedSelectors: ['0xa9059cbb'],
});
const preflight = new SponsorShieldPreflight(rpc, { policyHook: policy.asPolicyHook() });

// 2. Convert HTTP 402 Payment Required into a 0-PROS gasless 0x53 ERC-20 transfer
const x402 = await prepareX402GaslessPayment({
  wallet,
  preflight,
  payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
  challenge: {
    scheme: 'exact',
    network: 'pharos-atlantic',
    tokenAddress: PHAROS_ATLANTIC.contracts.rescueVault,
    recipient: '0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9',
    amountAtomic: 1_000_000n,
  },
});

// 3. Quote gas reservation in 6-decimal USDC micro-units with sponsor surcharge
const quote = quoteStablecoinGas({
  gasLimit: 50_000n,
  maxFeePerGasWei: ethers.parseUnits('2', 'gwei'),
  prosPriceUsd: 0.5,
  markupBps: 1000,
});
```

---

## 13. AI MCP Server (`talos-mcp`)

Run via `npm run mcp` or `npx talos-mcp`. Exposes 8 JSON-RPC 2.0 stdio tools:

| MCP Tool | Required Args | Purpose |
| :--- | :--- | :--- |
| `pharos_audit_sponsor` | *(optional)* `sponsorAddress` | 6-point SponsorRegistry & runway audit |
| `pharos_preflight_0x53` | `sender` | 6-stage preflight firewall + `2x baseFee` sizing |
| `pharos_route_sponsor` | `sender` | Parallel multi-sponsor routing & failover |
| `pharos_diagnose_tx` | `txHash` | 4-way fee attribution & compensation calculation |
| `pharos_fuzz_sponsor` | *(optional)* `sponsorAddress` | 8-vector red-team security scorecard (`A+` to `F`) |
| `pharos_lint_sponsor_sol` | `soliditySource` | Static Block-STM & determinism Solidity linter |
| `pharos_quote_usdc` | *(optional)* `gasLimit`, `maxFeeGwei` | Quote `0x53` gas fee in 6-decimal USDC micro-units |
| `pharos_scan_rescue` | `walletAddress` | Live `PharosRescueVault` exposure & rescue check |

---

## 14. Production Lifecycle, Multi-RPC Failover, Vault Admin & Declarative Policies

```ts
// Multi-endpoint RPC failover
const rpc = new MultiRpcClient([process.env.ZAN_RPC_URL!, PHAROS_ATLANTIC.defaultRpcUrl]);

// Collision-free local nonce queue
const nonces = new SponsoredNonceManager(rpc);
const nonce = await nonces.acquire(wallet.address);

// Replace-by-fee (+20% bump clamped to payer maxGasPriceOf)
const bumped = await replaceSponsoredTx(rpc, wallet, raw0x53Hex, { feeBumpPercent: 20, broadcast: true });

// Wait for confirmation + automatic ReceiptForensics
const result = await waitForSponsoredReceipt(rpc, bumped.broadcastedHash!, { timeoutMs: 60_000 });

// SponsorRegistry admin calldata & top-up recommendation
const vault = new SponsorVaultManager();
const topUp = vault.calculateTopUp(registryState, ethers.parseEther('25'));
const lockTx = vault.encodeLockFor(sponsorAddr, topUp.recommendedTopUpWei);

// Declarative JSON policy file (`talos.policy.json`)
const hook = createDeclarativePolicyHook(loadPolicyFile('./talos.policy.json'));

// EOA Payer 65-byte ECDSA authorization (supports sender == payer)
const eoaSigned = signEoaSponsoredTransaction(senderWallet, payerWallet, txFields);
const eoaCheck = verifyEoaPayerAuthorization({ ...txFields, sender: senderWallet.address, expectedPayer: payerWallet.address }, eoaSigned.payerData);

// EIP-1193 / viem provider adapter
const viemRpc = fromEip1193Provider(publicClient.transport);

// Multi-block vault reconciliation, Prometheus metrics & concurrency analyzer
const range = await scanSponsorBlocks(rpc, sponsorAddr, 34569000, 34569050);
const promText = formatPrometheusMetrics(auditReport, cb.getSnapshot());
const race = await analyzeConcurrencyOrder(rpc, [txHash1, txHash2]);
```
