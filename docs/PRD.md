# PRD: `talos`

**Version:** 1.0  
**Repository:** `https://github.com/Fanreza/talos`  
**Target Network:** Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`, Token `PROS`) & Pharos Mainnet  
**Challenge Track:** Track 2 (Preflight Guard, Diagnostics, Security Suite, Pool Monitor, AI Payments & MCP Kit)

---

## 1. Executive Summary

`talos` is an all-in-one, open-core **TypeScript SDK, CLI (`talos`), Express Relayer Middleware, Static Block-STM Linter, 8-Vector Red-Team Fuzzer, `x402` AI Payment & USDC Gas Quoter, and MCP Server (`talos-mcp`)** for **Pharos Native Sponsored Transactions (`0x53`)** and `SponsorRegistry`.

Unlike read-only post-mortem receipt auditors, `talos` covers the **entire active gasless developer lifecycle**:
1. **Write (`talos lint`):** Static Solidity linter enforcing Pharos Block-STM parallelism and determinism rules in `willPay`.
2. **Test (`talos fuzz`, `talos report`, `talos badge`):** 8-vector automated Red-Team Fuzzer (`A+` to `F`), 6-point `SponsorRegistry` trust audit, and Shields.io badge generator before locking 200 to 400 PROS.
3. **Integrate (`withPharosGasless`, `VoucherKit`, `talos init`):** 1-line wallet adapter, EIP-712 `payerData` vouchers, 1-second project scaffolder, and 3-line Express/HTTP Relayer Middleware.
4. **Protect (`preflight`, `route`, `GaslessCircuitBreaker`, `AgentSpendPolicy`):** 6-stage preflight firewall, `2x baseFee` gas optimizer, multi-sponsor auto-failover, automatic revert-rate circuit breaker, and AI agent spend caps/kill-switch.
5. **Pay (`prepareX402GaslessPayment`, `quoteStablecoinGas`):** Bridges HTTP `402 Payment Required` (`x402`) to 0-PROS `0x53` ERC-20 transfers and quotes gas reservations in 6-decimal USDC micro-units.
6. **Operate & Debug (`doctor`, `diff`, `decode`, `watch`, `diagnose`, `reconcile`):** 1-command network doctor, side-by-side tx comparator, offline 14-field `0x53` envelope decoder, live vault watchdog, 4-way forensics, and CSV/JSON/MD revert compensation ledgers.
7. **AI-Native (`talos-mcp` + `SKILL.md`):** Standard MCP stdio server exposing 8 live tools to Claude Desktop, Cursor, Windsurf, and Antigravity.

---

## 2. Open-Core Business Model
- **Open-Source Developer Layer (Apache-2.0, Free Forever):** `talos` SDK, CLI, Middleware, Linter, Fuzzer, and `talos-mcp` server for mass Pharos ecosystem adoption and `PharosNetwork/examples` integration.
- **Managed Sponsorship & Cloud Observability (Commercial Path):** Free testnet; mainnet managed `SponsorRegistry` vaults (8% to 10% gas surcharge fronting the 200 to 400 PROS water-level capital, matching Alchemy/Pimlico) + SaaS webhook alerts & automated off-chain revert compensation.
