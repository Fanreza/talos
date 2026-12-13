# Architecture Decision Records (ADRs): `talos`

This log captures key architectural decisions for `talos` (`https://github.com/Fanreza/talos`) on Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`).

---

## ADR-001: Target Track 2 (SDK + CLI + Middleware) Over Track 1 / Track 3

- **Status:** Accepted
- **Date:** 2026-12-13
- **Context:** The Build Gasless on Pharos challenge offers three tracks: Track 1 (Solidity `willPay` contract), Track 2 (Preflight Guard / Diagnostics / Pool Monitor SDK/CLI), and Track 3 (Minimal Gasless App / Agent Loop). Track 1 requires requesting ~400 PROS funding via email before Dec 16, and Track 3 requires allowlisting on `TargetedSponsor` plus browser/UI setup for reviewers.
- **Decision:** Anchor the submission in **Track 2** as a reusable TypeScript SDK, CLI, and Relayer Middleware.
- **Alternatives Considered:**
  - *Track 1 Solidity policy contract:* High competition, external funding approval dependency.
  - *Track 3 Web dApp:* Higher reviewer friction during fresh-account reproduction.
- **Consequences:** Zero external approval blockers, immediate on-chain verification against `ChallengeSponsor`, highest mergeability into `PharosNetwork/examples`, and deterministic fresh-account reproducibility.

---

## ADR-002: Registry-Aware Water-Level & Exit Checks Over Hardcoded Watermarks

- **Status:** Accepted
- **Date:** 2026-12-13
- **Context:** The starter kit's `tracks/02-preflight-guard/preflight_guard.mjs` checks `lockedBalanceOf(payer) >= 0.5 PROS`. On Pharos Atlantic `v0.19.0`, the protocol rejects transactions whenever `lockedBalanceOf < waterLevel` (~200 PROS at 10 gwei, ~400 PROS at 20 gwei), `withdrawalOf(payer).amount > 0`, or `maxFeePerGas > maxGasPriceOf(payer)`.
- **Decision:** Read `lockedBalanceOf`, `maxGasPriceOf`, and `withdrawalOf` directly from `SponsorRegistry` (`0x6971878d08a820dcd2ac83a879752788ade4f6c5`), compute water-level headroom dynamically from `maxGasPriceOf`, and reject exiting sponsors before signing.
- **Alternatives Considered:** Static threshold watermark (misses `TX_SPONSOR_WITHDRAW_PENDING` and `TX_SPONSOR_BELOW_WATER_LEVEL`).
- **Consequences:** Eliminates false-positive preflight approvals and prevents pre-inclusion RPC rejections.

---

## ADR-003: Tight Quota-Aware Gas Sizing & Fee Clamping

- **Status:** Accepted
- **Date:** 2026-12-13
- **Context:** Because `willPay` executes before the target call, quota policies deduct `gasLimit * maxFeePerGas` upfront, while `SponsorRegistry` settles `gasUsed * effectiveGasPrice` at block end. Over-padded gas limits create *phantom quota burn* that permanently shrinks user budgets even though gas refunds return to the sponsor vault.
- **Decision:** Size `gasLimit` from sponsored `eth_estimateGas` with a tight configurable buffer (default `+12%`, bounded by policy cap) and clamp `maxFeePerGas <= maxGasPriceOf(payer)`.
- **Alternatives Considered:** Fixed high gas limit (e.g., `500_000`) or uncapped `+20%` buffer.
- **Consequences:** Minimizes upfront quota consumption per transaction while keeping enough headroom for minor state variance.

---

## ADR-004: Off-Chain Revert Compensation Ledger Rather Than On-Chain Post-Hooks

- **Status:** Accepted
- **Date:** 2026-12-13
- **Context:** Pharos `0x53` does not have an ERC-4337 `postOp` hook. `willPay` runs strictly before target execution, so approved transactions that revert in the target contract still burn sponsor quota. `SPONSOR_POLICY_NOTES.md` explicitly recommends compensating off-chain from receipt status when needed.
- **Decision:** Build a deterministic `CompensationLedger` module (`reconcile`) that parses confirmed receipts, verifies `QuotaReserved` logs + `status: 0x0`, calculates `actualSettledWei` and `phantomQuotaBurnWei`, and outputs structured off-chain refund/compensation records.
- **Alternatives Considered:** Attempting on-chain refund logic inside `willPay` (impossible per protocol execution order).
- **Consequences:** Directly implements Pharos's recommended architecture and gives sponsor operators verifiable accounting without breaking parallel execution.

---

## ADR-005: Multi-Sponsor Smart Routing With Parallel Preflight Failover

- **Status:** Accepted
- **Date:** 2026-12-13
- **Context:** Inspired by ZeroDev UltraRelay's multi-provider failover, production dApps and AI agents on Pharos cannot afford downtime when a single sponsor enters `withdrawalPending` or exhausts per-user quota.
- **Decision:** Implement `MultiSponsorRouter` (`route`) to run `preflight()` across candidate sponsors in parallel and select the healthiest, lowest-reservation eligible sponsor with a full rejection audit trail for skipped candidates.
- **Alternatives Considered:** Hardcoded single sponsor per dApp (single point of failure).
- **Consequences:** Enables resilient gasless UX for DeFi, RWA onboarding, and autonomous AI agents.

---

## ADR-006: Lean Zero-Bloat Runtime Package (SDK + CLI + Middleware + MCP, No Heavy Frontend)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Context:** Track 2 developer tools must install fast (`npm ci`), work deterministically in CI and reviewer environments, and integrate cleanly into `PharosNetwork/examples`.
- **Decision:** Keep `talos` strictly lean with only `ethers` and `dotenv` as runtime dependencies, exposing a TypeScript SDK, 16-command CLI (`talos`), Express relayer middleware, and 8-tool MCP server (`talos-mcp`), paired with a deployed live reference contract (`PharosRescueVault`).
- **Consequences:** Sub-2-second `npm test` (25 unit tests), instant `npm install github:Fanreza/talos`, and zero UI fragility during reviewer reproduction.

---

## ADR-007: Static Block-STM Linting, Red-Team Fuzzing & AI `x402` Payment Bridge

- **Status:** Accepted
- **Date:** 2026-12-14
- **Context:** Pharos's unique Block-STM parallel execution, deterministic `willPay` constraints, and `x402` AI agent ecosystem create tooling gaps not addressed by generic EVM libraries or read-only receipt auditors.
- **Decision:** Ship `lintSponsorSolidity` (static Block-STM & determinism analyzer), `SponsorRedTeamFuzzer` (8-vector zero-cost attack scorer), `GaslessCircuitBreaker`, `AgentSpendPolicy`, `quoteStablecoinGas`, and `prepareX402GaslessPayment` inside `talos` and expose them via `talos-mcp`.
- **Consequences:** Covers the entire active gasless developer lifecycle from Solidity authoring to AI-agent production payments with zero overlap against post-mortem block auditors.
