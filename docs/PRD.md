# PRD: `talos`

**Version:** 1.0  
**Repository:** `https://github.com/Fanreza/talos`  
**Target Network:** Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`, Token `PROS`) & Pharos Mainnet  
**Track:** Track 2 (Preflight Guard, Diagnostics, Policy Testing & Pool Monitor)

---

## 1. Summary

`talos` is a TypeScript SDK, CLI (`talos`), HTTP relayer middleware, static Solidity linter, policy boundary tester, `x402` payment helper, and MCP server (`talos-mcp`) for Pharos native type-`0x53` sponsored transactions and `SponsorRegistry`.

Modules:
1. **Static Linter (`talos lint`):** Checks Solidity `willPay` contracts for Pharos Block-STM shared-slot writes and non-deterministic block reads.
2. **Policy & Vault Testing (`talos fuzz`, `talos audit`, `talos report`):** Runs 8 read-only boundary checks against a sponsor contract and inspects `SponsorRegistry` locked balance, water level, gas cap, and withdrawal state.
3. **Client & Middleware (`withPharosGasless`, `VoucherKit`, `createSponsorGuardMiddleware`):** Combines 6-stage preflight validation, `2x baseFee` gas sizing, multi-sponsor failover, rolling revert-rate circuit breaking, and EIP-712 `payerData` voucher helpers.
4. **Payments & Spend Controls (`prepareX402GaslessPayment`, `quoteStablecoinGas`, `AgentSpendPolicy`):** Prepares gasless `0x53` ERC-20 transfers for `x402` HTTP 402 flows, quotes gas in 6-decimal USDC micro-units, and enforces per-session spend/allowlist limits.
5. **Diagnostics & Replay (`diagnose`, `reconcile`, `diff`, `decode`, `watch`, `CachingRpcClient`):** Attributes fees across receipts, computes off-chain revert compensation ledgers (CSV/JSON/MD), decodes raw `0x53` envelopes offline, and supports fail-closed RPC replay caching.
6. **MCP Server (`talos-mcp`):** Exposes 8 JSON-RPC 2.0 stdio tools for IDE and agent integrations.

---

## 2. Sustainability Model
- **Open-Source Core (Apache-2.0):** SDK, CLI, middleware, linter, and MCP server remain free and open source.
- **Optional Managed Infrastructure:** Hosted `SponsorRegistry` vaults with standard gas surcharge (8% to 10% on mainnet) plus webhook monitoring and automated off-chain quota reconciliation.
