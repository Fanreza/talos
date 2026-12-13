# PRD: Pharos Gasless Kit (`pharos-gasless-kit`)

**Version:** 2.0 (Unified Track 2 Production Kit)  
**Target Network:** Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`, Token `PROS`) & Pharos Mainnet  
**Challenge Track:** Track 2 (Preflight Guard, Diagnostics, Security Suite, Pool Monitor & AI MCP Kit)

---

## 1. Executive Summary

`pharos-gasless-kit` is an all-in-one, open-core **Production Runtime, Security Suite, and AI-Native MCP Kit** for **Pharos Native Sponsored Transactions (`0x53`)** and `SponsorRegistry`.

Unlike read-only post-mortem receipt auditors, `pharos-gasless-kit` covers the **entire gasless developer lifecycle**:
1. **Write (`lint-sponsor`):** Static Solidity linter enforcing Pharos Block-STM parallelism and determinism rules in `willPay`.
2. **Test (`fuzz` & `audit-sponsor`):** 8-vector automated Red-Team Fuzzer (`A+` to `F`) and 6-point `SponsorRegistry` trust audit before locking 200 to 400 PROS.
3. **Integrate (`withPharosGasless` & `VoucherKit`):** 1-line wallet adapter, EIP-712 `payerData` vouchers, and 3-line Express/HTTP Relayer Middleware.
4. **Protect (`preflight`, `route`, `GaslessCircuitBreaker`):** 6-stage preflight firewall, `2x baseFee` gas optimizer, multi-sponsor auto-failover, and automatic revert-rate circuit breaker.
5. **Operate (`watch`, `diagnose`, `reconcile`):** Live vault watchdog with webhooks, 4-way fee-attribution forensics, and off-chain revert compensation ledgers (CSV/JSON/MD).
6. **AI-Native (`pharos-0x53-mcp` + `SKILL.md`):** Standard MCP stdio server plugging all 7 tools into Claude Desktop, Cursor, Windsurf, and Antigravity.

---

## 2. Differentiation & Ecosystem Role

- **Zero overlap with read-only block auditors:** Focuses on active pre-broadcast prevention, multi-sponsor failover, circuit-breaking, static Block-STM linting, dynamic red-team fuzzing, and AI-agent MCP tooling.
- **Proven end-to-end on real contracts:** Ships with a deployed, parallel-safe reference contract (`PharosRescueVault` at `0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8`) and a confirmed 0-PROS gasless `emergencyRevoke()` transaction (`0x72adf2...7b8f983c`) alongside full `ChallengeSponsor` boundary proofs.
- **Open-Core Commercial Model:** Free MIT/Apache-2.0 SDK, CLI, and MCP Server for mass ecosystem adoption + optional hosted Managed Vaults (8% to 10% mainnet gas surcharge) and SaaS Policy/Alerting tiers (Alchemy/Pimlico/ZeroDev proven model).
