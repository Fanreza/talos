# Technical Specification: `talos`

**Repository:** `https://github.com/Fanreza/talos`  
**Protocol Baseline:** Pharos Atlantic Testnet `v0.19.0` (Chain ID `688689`, Token `PROS`)  
**Track:** Track 2 (Preflight Guard, Diagnostics, Security Fuzzer, Pool Monitor, AI Payments & MCP Kit)  
**Spec References:** `PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md`, `starter-kit v0.20.0`, `docs/SPONSOR_POLICY_NOTES.md`

---

## 1. Network & Live Contract Constants

| Constant | Value |
| :--- | :--- |
| Chain ID | `688689` (`0xa8231`) |
| Default Public RPC | `https://atlantic.dplabs-internal.com` (rate-limited; built-in pacing + 429 backoff) |
| Explorer | `https://atlantic.pharosscan.xyz` |
| `SponsorRegistry` | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` |
| `ChallengeSponsor` | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` |
| `ReferenceApp` | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` (`run(uint256)`) |
| `FaucetSponsor` | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` |
| `TargetedSponsor` | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` |
| `PharosRescueVault` (Live Example) | `0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8` |
| Sponsored Tx Type | `0x53` (EIP-2718, 14-field RLP payload) |
| `ISponsor.willPay` Selector | `0x1e0cf379` |

---

## 2. Full Lifecycle Architecture (6 Interlocking Phases)

```mermaid
flowchart TD
    Write["1. Write Sponsor.sol"] --> Linter["SponsorSolidityLinter (lint-sponsor)"]
    Linter --> Fuzzer["2. SponsorRedTeamFuzzer (fuzz) + TrustAuditor (audit-sponsor)"]
    Fuzzer --> Adapter["3. withPharosGasless() + VoucherKit (payerData)"]
    Adapter --> CB["4. GaslessCircuitBreaker"]
    CB --> Router["MultiSponsorRouter (Auto-Failover)"]
    Router --> Preflight["SponsorShieldPreflight (6-Stage + 2x baseFee)"]
    Preflight --> Codec["0x53 RLP Codec & Signer"]
    Codec --> RPC["Resilient / Caching PharosRpcClient"]
    RPC --> Forensics["5. ReceiptForensics (4-Way) + CompensationLedger"]
    RPC --> Watchdog["PoolWatchdog (Webhooks)"]
    MCP["6. pharos-0x53-mcp (7 MCP Tools for AI Agents)"] --> Linter
    MCP --> Fuzzer
    MCP --> Router
    MCP --> Forensics
```

---

## 3. Complete Module Specification

### 3.1 `src/core/codec.ts` (0x53 RLP Codec & Signer)
- Encodes/decodes 14-field EIP-2718 type-`0x53` transactions with canonical RLP scalar stripping (strips leading `0x00` on `r`/`s`).
- Computes `senderDigest` (`0x53 || rlp(11 fields)`) and `computeEoaPayerDigest` (`0x53 || 0x00 || rlp(6 fields)`).
- Fail-closed: rejects non-`0x53` prefix, wrong field count (`!= 14`), and zero `payer`.
- Anchored byte-for-byte to the official EIP test vector (`0xc66e09ea...9607fe`).

### 3.2 `src/core/rpc.ts` & `src/core/replay.ts` (Resilient & Offline-Replay RPC)
- `PharosRpcClient`: automatic request pacing on public Atlantic RPC + exponential backoff retry on HTTP `429` / `-32011` CU limits.
- `CachingRpcClient`: supports `record` mode (persists deterministic JSON cache per method+params) and `replay` mode (**fails closed** on any cache miss with zero network access).

### 3.3 `src/core/registry.ts` (SponsorRegistry Reader & ERC-165)
- Reads `lockedBalanceOf`, `maxGasPriceOf`, `withdrawalOf`, `getWithdrawDelayBlocks`.
- Computes dynamic protocol water level (`20_000_000_000 * maxGasPriceWei`) and headroom.
- Probes ERC-165 (`0x01ffc9a7`, `0xffffffff`, `0x1e0cf379`) as advisory on Atlantic `v0.19.0`.

### 3.4 `src/core/preflight.ts` (6-Stage Firewall & Base-Fee Gas Optimizer)
- Stage 1: Sender activation & `value` balance check.
- Stage 2: `SponsorRegistry` health (`withdrawalOf == 0`, `lockedBalance >= waterLevel`, `maxGasPrice > 0`).
- Stage 3: ERC-165 advisory compliance check.
- Stage 4: On-chain `checkPayment` / `remainingBudgetWei` + optional external policy webhook hook.
- Stage 5: Base-fee-aware fee sizing (`2x baseFeePerGas`, clamped to `maxGasPriceOf`) + tight `+12%` gas sizing capped at `min(maxGasLimitPerTx, policyCap)`.
- Stage 6: Full sponsored `eth_call` simulation blocking app-level reverts before signing (`savedQuotaBurn: true`).

### 3.5 `src/core/router.ts` & `src/core/circuitBreaker.ts`
- `MultiSponsorRouter`: evaluates candidate sponsors in parallel and fails over automatically when primary is exhausted, declining, or exiting.
- `GaslessCircuitBreaker`: rolling-window state machine (`CLOSED` -> `OPEN` -> `HALF_OPEN`) that trips `OPEN` when revert rate exceeds threshold, protecting sponsor vaults from frontend revert loops.

### 3.6 `src/core/voucher.ts` (EIP-712 Off-Chain VoucherKit for `payerData`)
- `signGaslessVoucher(signer, domain, voucher)`: signs scoped EIP-712 ticket bound to `(sender, target, selector, maxGasLimit, deadline, nonce)`.
- `verifyGaslessVoucher(domain, voucher, signature)`: recovers signer and verifies expiry + selector + sender binding.
- `encodeVoucherPayerData` / `decodeVoucherPayerData`: ABI-packs `(voucher, signature)` directly into `0x53` `payerData`.

### 3.7 `src/core/client.ts` (`withPharosGasless` 1-Line Drop-In Adapter)
- Wraps `ethers.Wallet` + `MultiSponsorRouter` + `GaslessCircuitBreaker` + `VoucherKit` + `0x53` Signer into a single `sendSponsored({ to, data, value, dryRun })` call.

### 3.8 `src/core/linter.ts` (`SponsorSolidityLinter` / `shield lint-sponsor`)
- Static analyzer for Solidity `willPay(PaymentContext)` contracts enforcing `SPONSOR_POLICY_NOTES.md`:
  - `NO_BLOCK_TIME_DEPENDENCY`: flags `block.timestamp`, `block.number`, `blockhash`, `block.prevrandao` inside `willPay`.
  - `NO_SELFDESTRUCT`: flags `selfdestruct` inside `willPay`.
  - `REQUIRE_SENDER_MATCH`: warns if `ctx.sender != msg.sender` / `msg.sender == ctx.sender` check is absent.
  - `BLOCK_STM_PARALLELISM`: flags shared non-mapping state mutations (`totalSponsored++`, `globalCount +=`) inside `willPay` that serialize Pharos Block-STM execution.
  - `NO_EXTERNAL_CALLS`: flags `.call(` / `.staticcall(` / external interface calls inside `willPay`.

### 3.9 `src/core/fuzzer.ts` (`SponsorRedTeamFuzzer` / `shield fuzz`)
- Runs 8 zero-cost `eth_call` & registry red-team vectors (`SENDER_MISMATCH_SPOOF`, `PAYER_DATA_SPOOF`, `NON_ZERO_VALUE_BYPASS`, `WRONG_TARGET_BYPASS`, `WRONG_SELECTOR_BYPASS`, `GAS_LIMIT_GRIEFING`, `WATER_LEVEL_CLIFF`, `WITHDRAWAL_EXIT_FREEZE`) and assigns Security Grade `A+` to `F`.

### 3.10 `src/core/forensics.ts`, `compensation.ts`, `auditor.ts`, `watchdog.ts`, `middleware/express.ts`
- 4-way receipt classification (`SPONSORED_SUCCESS`, `APPROVED_TARGET_REVERTED`, `SPONSOR_POLICY_DECLINED`, `PRE_INCLUSION_RPC_REJECTED`) + RPC error decoder.
- Phantom-burn & off-chain revert compensation ledger (`JSON` / `CSV` / `Markdown`).
- 6-point sponsor trust auditor & webhook pool watchdog.
- Drop-in Express/HTTP relayer middleware with built-in `GaslessCircuitBreaker` support.

### 3.11 `src/core/payments.ts` (AI `x402` Bridge, Stablecoin Quoter & AgentSpendPolicy)
- `prepareX402GaslessPayment`: encodes ERC-20 `transfer(recipient, amount)` from an `x402` HTTP 402 payment challenge, runs 6-stage preflight, signs a type-`0x53` tx, and returns a base64 `X-PAYMENT` header.
- `quoteStablecoinGas`: converts `gasLimit * maxFeePerGasWei` into 6-decimal USDC micro-units with configurable PROS/USD rate and sponsor markup bps.
- `AgentSpendPolicy`: enforces per-session tx cap, per-session PROS spend cap, target/selector allowlists, and manual kill-switch via `asPolicyHook()`.

### 3.12 `src/cli/index.ts` (`talos` CLI, 16 Commands)
`report`, `doctor`, `diff`, `decode`, `cost-compare`, `quote-usdc`, `init`, `lint`, `fuzz`, `badge`, `audit`, `preflight`, `route`, `diagnose`, `reconcile`, `watch`.

### 3.13 `src/mcp/server.ts` (`talos-mcp` Server, 8 MCP Tools)
Standard JSON-RPC 2.0 Model Context Protocol stdio server exposing 8 tools:
`pharos_audit_sponsor`, `pharos_preflight_0x53`, `pharos_route_sponsor`, `pharos_diagnose_tx`, `pharos_fuzz_sponsor`, `pharos_lint_sponsor_sol`, `pharos_quote_usdc`, `pharos_scan_rescue`.
