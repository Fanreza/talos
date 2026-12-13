# `talos`

**All-in-One TypeScript SDK, CLI (`talos`), Express Relayer Middleware, Block-STM Solidity Linter, 8-Vector Red-Team Fuzzer, AI Payment (`x402 -> 0x53`) & Stablecoin Quoter, and MCP Server (`talos-mcp`) for Pharos Native Sponsored Transactions (`0x53`).**

Built for **Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`)** and Pharos Mainnet.

![talos Security Grade: A+](https://img.shields.io/badge/talos%20Security-A%2B%20(8%2F8)-A3F7BF)

---

## Why `talos`?

Pharos native sponsorship (`0x53` + `SponsorRegistry` + `ISponsor.willPay`) has four protocol rules that standard EVM tooling (`viem`/`ethers`) does not cover:
1. **App-level reverts still burn sponsor quota & PROS** (`willPay` runs before target execution).
2. **Upfront `gasLimit * maxFeePerGas` reservation vs. block-end `gasUsed * effectiveGasPrice` settlement** creates *phantom quota burn* if gas or fee caps are over-padded.
3. **Block-STM parallel execution** gets serialized if `willPay` writes to a shared scalar storage slot.
4. **SponsorRegistry water-level cliffs & 256-block withdrawal exits** silently reject transactions unless monitored and failed over automatically.

`talos` gives Pharos teams one lightweight package (only `ethers` and `dotenv` at runtime) covering the **entire gasless developer lifecycle**: Write -> Fuzz -> Integrate -> Protect -> Pay (`x402`/USDC) -> Monitor -> Debug -> AI-Assist.

---

## Installation

### Install directly in any Node.js / TypeScript project
```bash
npm install github:Fanreza/talos
```
*(Runs `prepare` -> `npm run build` automatically on install.)*

### Clone & run locally
```bash
git clone https://github.com/Fanreza/talos
cd talos
npm ci
npm run build
npm test          # 25 offline unit & fail-closed invariant tests
```

---

## Quick Usage Guide

### 1. Send a Protected Gasless `0x53` Tx in 3 Lines (`withPharosGasless`)
```ts
import { ethers } from 'ethers';
import { PHAROS_ATLANTIC, withPharosGasless } from 'talos';

const client = withPharosGasless(new ethers.Wallet(process.env.PRIVATE_KEY_A!), {
  sponsors: [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ],
  circuitBreaker: { windowSize: 10, maxRevertRate: 0.3, cooldownMs: 60_000 },
});

const res = await client.sendSponsored({
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
  dryRun: true, // set false to broadcast live
});
```

### 2. AI Agent Guardrails, `x402 -> 0x53` Gasless Payments & USDC Gas Quoter
```ts
import {
  AgentSpendPolicy,
  prepareX402GaslessPayment,
  quoteStablecoinGas,
  SponsorShieldPreflight,
  PharosRpcClient,
  PHAROS_ATLANTIC,
} from 'talos';

// Enforce per-session tx cap, spend cap, allowlist & kill-switch for autonomous AI agents
const agentPolicy = new AgentSpendPolicy({
  maxTxPerSession: 10,
  maxReserveWeiPerSession: ethers.parseEther('0.01'),
  allowedTargets: [PHAROS_ATLANTIC.contracts.rescueVault],
});

const preflight = new SponsorShieldPreflight(
  new PharosRpcClient(PHAROS_ATLANTIC.defaultRpcUrl),
  { policyHook: agentPolicy.asPolicyHook() }
);

// Convert HTTP 402 Payment Required into a 0-PROS gasless 0x53 ERC-20 transfer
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

// Quote gas reservation in 6-decimal USDC micro-units with sponsor surcharge
const quote = quoteStablecoinGas({ gasLimit: 50_000n, maxFeePerGasWei: 2_000_000_000n });
```

### 3. CLI (`talos`): Zero Keys Needed for Doctor, Report, Lint, Fuzz, Diff, Decode & Quote
```bash
npx talos doctor                                                   # 1-command Atlantic & sponsor health check
npx talos report 0xfa219F1493D5ee63cEbC266327E40F0A299D431B        # Full Sponsor Report Card (audit + fuzz + badge)
npx talos cost-compare                                             # Quota efficiency & griefing cost-to-drain benchmark
npx talos quote-usdc --gas 50000 --gwei 2                          # Quote 0x53 gas fee in USDC micro-units
npx talos init my-talos-app                                        # Scaffold a ready-to-run talos + MCP starter project
npx talos lint path/to/MySponsor.sol                               # Static Block-STM & determinism Solidity linter
npx talos fuzz 0xfa219F1493D5ee63cEbC266327E40F0A299D431B          # 8-vector red-team fuzzer (0 PROS, A+ to F)
npx talos badge 0xfa219F1493D5ee63cEbC266327E40F0A299D431B         # Generate Shields.io Markdown security badge
npx talos diff <txHashA> <txHashB>                                 # Side-by-side 0x53 quota & settlement comparator
npx talos decode <raw0x53Hex>                                      # Offline 14-field 0x53 & VoucherKit inspector
npx talos audit 0xfa219F1493D5ee63cEbC266327E40F0A299D431B         # 6-point SponsorRegistry & tx-runway audit
npx talos preflight --sender 0x25fB52EE1942a3EfEF1732C8125ef953bc475B46 --run 0
npx talos route --sender 0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C --run 1
npx talos diagnose 0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f
npx talos reconcile <txHash1> <txHash2> --md                       # Off-chain revert compensation ledger (--csv|--md)
npx talos watch 0xfa219F1493D5ee63cEbC266327E40F0A299D431B          # Live SponsorRegistry vault & exit watchdog
```

### 4. Connect `talos-mcp` (8 Tools for Claude Desktop / Cursor / Windsurf / Antigravity)
```json
{
  "mcpServers": {
    "talos": {
      "command": "node",
      "args": ["dist/mcp/server.js"],
      "env": { "PHAROS_RPC_URL": "https://atlantic.dplabs-internal.com" }
    }
  }
}
```
Exposes 8 live tools: `pharos_audit_sponsor`, `pharos_preflight_0x53`, `pharos_route_sponsor`, `pharos_diagnose_tx`, `pharos_fuzz_sponsor`, `pharos_lint_sponsor_sol`, `pharos_quote_usdc`, and `pharos_scan_rescue`.

---

## Verified Live On-Chain Evidence (Pharos Atlantic Testnet)

Reproduce with fresh accounts:
```bash
cp .env.example .env            # Add PRIVATE_KEY_A / _B / _C (never commit .env)
npm run verify                  # Safe dry-run (0 PROS)
npm run verify -- --broadcast   # Live Atlantic broadcast + SUBMISSION_PROOF.md
```

Full wei-exact snapshots and proofs: **[SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md)**

| Verification Case | Account | Verdict | Tx Hash |
| :--- | :--- | :--- | :--- |
| **Control (`run(1)`)** | B | `SPONSORED_SUCCESS` (`0.0 PROS` from sender, quota `0.01 -> 0.00950088`) | [`0x504cd21b...12c842f`](https://atlantic.pharosscan.xyz/tx/0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f) |
| **Live 0-PROS `emergencyRevoke()`** | A | `SPONSORED_SUCCESS` (`allowance: UNLIMITED -> 0`, `0.0 PROS` from victim) | [`0x72adf2f4...7b8f983c`](https://atlantic.pharosscan.xyz/tx/0x72adf2f4fab153c5aa074951eb56bb1a709db7ea1e4e2c8e2b3d23227b8f983c) |
| **Unauthorized Decline (Zero Quota)** | C | `SPONSOR_POLICY_DECLINED` (no `QuotaReserved`, sender paid `-0.000057224 PROS`) | [`0xd6b69b33...3bd4ce2`](https://atlantic.pharosscan.xyz/tx/0xd6b69b33fcd728bcc49fe3ea09b8c4ef033d5ecdbd4a1eca85eb493fe3bd4ce2) |
| **Unguarded App-Revert Burn + Ledger** | A | `APPROVED_TARGET_REVERTED` (`QuotaReserved=0.0012 PROS`, off-chain refund ready) | [`0x3a5bd105...6d7b91e`](https://atlantic.pharosscan.xyz/tx/0x3a5bd105acd3e5762f566a4ec0b00d019c04a3cc2c78ae00084fbdfed6d7b91e) |
| **Red-Team Fuzz (`ChallengeSponsor`)** | - | Grade **`A+`** (`8/8` attack vectors defended, `0 PROS` spent) | Live `talos report` |
| **Static Lint (`ChallengeSponsor.sol`)** | - | Grade **`A+`** (`0` Block-STM / determinism findings) | Live `talos lint` |

---

## Documentation & Reference Files

- **[docs/API_REFERENCE.md](./docs/API_REFERENCE.md):** Complete SDK, CLI, Middleware, and MCP API reference
- **[docs/SPEC.md](./docs/SPEC.md):** Protocol constants, architecture, and module specs
- **[docs/PRD.md](./docs/PRD.md)** & **[docs/ADR.md](./docs/ADR.md):** Product requirements & Architecture Decision Records
- **[contracts/PharosRescueVault.sol](./contracts/PharosRescueVault.sol):** Live deployed parallel-safe reference contract ([`0x080f...5DA8`](https://atlantic.pharosscan.xyz/address/0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8))
- **[skills/pharos-rescue/SKILL.md](./skills/pharos-rescue/SKILL.md):** AI coding agent skill
- **[SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md):** Confirmed receipts & fee-attribution write-up

## License

Apache-2.0, see [LICENSE](./LICENSE).
