# Changelog

All notable changes to `talos` are documented in this file.

## [1.5.0] - 2026-12-14
### Added
- `WebhookAlertSink` (`src/core/webhooks.ts`): Discord, Slack, Telegram, and HMAC-SHA256 generic webhook dispatcher with per-alert cooldown deduplication.
- `formatOtelSpan` and `formatStructuredLog` (`src/core/webhooks.ts`): OpenTelemetry-compatible trace spans and structured JSON audit logs.
- `createViemSponsoredAdapter` (`src/core/viem.ts`): Zero-dependency structural adapter for `viem` / `wagmi` clients.
- `simulateSponsorMatrix` (`src/core/matrix.ts`) & `talos matrix` CLI: deterministic vault runway and revert-waste capacity planning across gas price and revert rate scenarios.
- `SponsoredBatchExecutor` (`src/core/batch.ts`): managed batch execution with monotonic nonces, multi-sponsor failover, and circuit breaker protection.
- Python SDK parity (`sdks/python`): `MultiSponsorRouter`, `GaslessCircuitBreaker`, and `talos-py` CLI (`doctor`, `preflight`, `route`, `diagnose`, `quote-usdc`).

## [1.4.0] - 2026-12-14
### Added
- Native Python SDK (`sdks/python`, package `talos-pharos`) with 14-field EIP-2718 `0x53` RLP codec/signer, EOA payer authorization, `PharosRpcClient`, `SponsorRegistryReader`, `SponsorShieldPreflight`, `ReceiptForensics`, `quote_stablecoin_gas`, and `pytest` CI job.
- Strict `uint64` bounds and `maxFeePerGas >= maxPriorityFeePerGas` checks in `src/core/codec.ts`.
- EIP-2 low-`s` ECDSA validation in `decodeSponsoredTransaction` and `verifyEoaPayerAuthorization`.
- `NO_TX_ORIGIN`, `block.coinbase`, and `gasleft()` checks in `lintSponsorSolidity`.
- `redactRpcUrl()` helper to scrub embedded API keys from RPC URLs.
- `--version`, `--json` flags (`doctor`, `report`, `diff`), deterministic exit codes (`0`/`1`/`2`), and `NO_COLOR`-compliant ANSI output in `talos` CLI.
- npm publishing hygiene: `files` allowlist, `engines`, `sideEffects: false`, `declarationMap`, `sourceMap`, `CHANGELOG.md`, and `SECURITY.md`.

## [1.3.0] - 2026-12-14
### Added
- Web Standard Fetch API handler (`createFetchSponsorGuardHandler`) for Next.js App Router, Hono, Cloudflare Workers, Bun, and Deno.
- Reusable GitHub Action (`action.yml`) for CI linting and optional fuzzing of `willPay` contracts.
- Recursive Solidity directory linter (`lintSponsorDirectory` / `talos lint <dir>`).
- Multi-framework AI tool schema exporter (`exportToolSchemas` / `talos export-tools --format openai|anthropic|mcp`).

## [1.2.0] - 2026-12-14
### Added
- EOA payer 65-byte ECDSA authorization helpers (`signEoaPayerAuthorization`, `verifyEoaPayerAuthorization`, `signEoaSponsoredTransaction`).
- Zero-dependency EIP-1193 / `viem` transport adapter (`fromEip1193Provider`).
- Multi-block range vault auditor (`scanSponsorBlocks` / `talos scan-blocks`), Prometheus metrics exporter (`formatPrometheusMetrics` / `talos metrics`), and concurrency order analyzer (`analyzeConcurrencyOrder` / `talos race`).

## [1.1.0] - 2026-12-14
### Added
- `SponsoredNonceManager`, `replaceSponsoredTx` (RBF speed-up), and `waitForSponsoredReceipt`.
- `MultiRpcClient` multi-endpoint failover.
- `SponsorVaultManager`, declarative `talos.policy.json` loader, `talos scaffold-sponsor`, and runnable `examples/`.

## [1.0.0] - 2026-12-14
### Added
- Initial release: `0x53` RLP codec, 6-stage `SponsorShieldPreflight`, `2x baseFee` optimizer, `MultiSponsorRouter`, `GaslessCircuitBreaker`, EIP-712 `VoucherKit`, `SponsorSolidityLinter`, `SponsorRedTeamFuzzer`, `ReceiptForensics`, `CompensationLedger`, `CachingRpcClient`, `prepareX402GaslessPayment`, `quoteStablecoinGas`, `AgentSpendPolicy`, Express relayer middleware, and 8-tool `talos-mcp` server.
