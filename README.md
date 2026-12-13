# `talos`

TypeScript SDK, CLI (`talos`), HTTP relayer middleware, static Solidity linter, sponsor security tester, `x402` payment helper, and MCP server (`talos-mcp`) for Pharos native type-`0x53` sponsored transactions.

Targets **Pharos Atlantic Testnet (`v0.19.0`, Chain ID `688689`)** and Pharos Mainnet.

---

## Overview

Pharos native sponsorship (`0x53` + `SponsorRegistry` + `ISponsor.willPay`) introduces four operational behaviors not covered by standard EVM libraries:
1. Application-level reverts still debit sponsor quota and settle gas from the payer vault (`willPay` executes before the target call).
2. Upfront quota reservation (`gasLimit * maxFeePerGas`) can exceed block-end settlement (`gasUsed * effectiveGasPrice`) when gas limits or fee caps are oversized.
3. Writing to shared scalar storage slots inside `willPay` serializes transactions under Pharos Block-STM parallel execution.
4. Transactions are rejected before inclusion when a sponsor vault drops below the protocol water level, exceeds `maxGasPriceOf`, or has a pending withdrawal (`withdrawalOf.amount > 0`).

`talos` packages runtime dependencies (`ethers`, `dotenv`) with composable modules covering contract linting, preflight validation, multi-sponsor routing, relayer middleware, receipt attribution, and MCP integration.

---

## Installation

Install directly from GitHub:
```bash
npm install github:Fanreza/talos
```

Or clone and build locally:
```bash
git clone https://github.com/Fanreza/talos
cd talos
npm ci
npm run build
npm test
```

---

## Usage

### 1. Sponsored Transaction Client (`withPharosGasless`)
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
  dryRun: true,
});
```

### 2. Spend Policy, `x402` Settlement & USDC Fee Quoter
```ts
import {
  AgentSpendPolicy,
  prepareX402GaslessPayment,
  quoteStablecoinGas,
  SponsorShieldPreflight,
  PharosRpcClient,
  PHAROS_ATLANTIC,
} from 'talos';

const policy = new AgentSpendPolicy({
  maxTxPerSession: 10,
  maxReserveWeiPerSession: ethers.parseEther('0.01'),
  allowedTargets: [PHAROS_ATLANTIC.contracts.rescueVault],
});

const preflight = new SponsorShieldPreflight(
  new PharosRpcClient(PHAROS_ATLANTIC.defaultRpcUrl),
  { policyHook: policy.asPolicyHook() }
);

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

const quote = quoteStablecoinGas({ gasLimit: 50_000n, maxFeePerGasWei: 2_000_000_000n });
```

### 3. CLI (`talos`)
```bash
npx talos doctor                                                   # Network & sponsor status check
npx talos report 0xfa219F1493D5ee63cEbC266327E40F0A299D431B        # Combined vault audit & policy test report
npx talos cost-compare                                             # Gas reservation vs settlement comparison
npx talos quote-usdc --gas 50000 --gwei 2                          # Estimate gas cost in USDC micro-units
npx talos init my-talos-app                                        # Generate starter project files
npx talos scaffold-sponsor MySponsor.sol                           # Generate parallel-safe ISponsor contract
npx talos lint contracts/                                          # Static Block-STM & determinism linter (file or folder)
npx talos export-tools --format openai                             # Export 8 tool schemas (openai | anthropic | mcp)
npx talos fuzz 0xfa219F1493D5ee63cEbC266327E40F0A299D431B          # 8-case dry-run policy boundary check
npx talos diff <txHashA> <txHashB>                                 # Side-by-side 0x53 transaction comparison
npx talos decode <raw0x53Hex>                                      # Offline 14-field 0x53 envelope decoder
npx talos audit 0xfa219F1493D5ee63cEbC266327E40F0A299D431B         # SponsorRegistry vault & runway check
npx talos preflight --sender 0x25fB52EE1942a3EfEF1732C8125ef953bc475B46 --run 0
npx talos route --sender 0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C --run 1
npx talos diagnose 0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f
npx talos reconcile <txHash1> <txHash2> --md                       # Revert compensation ledger (--csv|--md)
npx talos scan-blocks --from <N> --to <M>                          # Multi-block vault & QuotaReserved reconciliation
npx talos race <txHash1> <txHash2>                                 # In-block concurrency order analyzer
npx talos metrics 0xfa219F1493D5ee63cEbC266327E40F0A299D431B       # Prometheus gauge metrics for Grafana/Datadog
npx talos watch 0xfa219F1493D5ee63cEbC266327E40F0A299D431B          # SponsorRegistry vault monitor
```

### 4. MCP Server (`talos-mcp`)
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
Tools exposed: `pharos_audit_sponsor`, `pharos_preflight_0x53`, `pharos_route_sponsor`, `pharos_diagnose_tx`, `pharos_fuzz_sponsor`, `pharos_lint_sponsor_sol`, `pharos_quote_usdc`, and `pharos_scan_rescue`.

### 5. GitHub Action & Edge Runtime Handler
Use `talos` as a CI gate in any Pharos Solidity repository:
```yaml
- uses: Fanreza/talos@v1.3.0
  with:
    path: contracts/
```
For Next.js App Router, Hono, Cloudflare Workers, Bun, or Deno, use `createFetchSponsorGuardHandler({ preflight, candidates, circuitBreaker })` (standard `Request -> Response`).

---

## On-Chain Test Evidence (Pharos Atlantic Testnet)

Reproduce with fresh accounts:
```bash
cp .env.example .env            # Set PRIVATE_KEY_A, PRIVATE_KEY_B, PRIVATE_KEY_C (do not commit .env)
npm run verify                  # Dry-run
npm run verify -- --broadcast   # Broadcast and write SUBMISSION_PROOF.md
```

Full snapshots and fee attribution: **[SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md)**

| Case | Account | Classification | Tx Hash |
| :--- | :--- | :--- | :--- |
| **Control (`run(1)`)** | B | `SPONSORED_SUCCESS` (`0.0 PROS` sender delta, quota `0.01 -> 0.00950088`) | [`0x504cd21b...12c842f`](https://atlantic.pharosscan.xyz/tx/0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f) |
| **Gasless `emergencyRevoke()`** | A | `SPONSORED_SUCCESS` (`allowance: UNLIMITED -> 0`, `0.0 PROS` sender delta) | [`0x72adf2f4...7b8f983c`](https://atlantic.pharosscan.xyz/tx/0x72adf2f4fab153c5aa074951eb56bb1a709db7ea1e4e2c8e2b3d23227b8f983c) |
| **Zero-Quota Decline** | C | `SPONSOR_POLICY_DECLINED` (no `QuotaReserved`, sender paid `-0.000057224 PROS`) | [`0xd6b69b33...3bd4ce2`](https://atlantic.pharosscan.xyz/tx/0xd6b69b33fcd728bcc49fe3ea09b8c4ef033d5ecdbd4a1eca85eb493fe3bd4ce2) |
| **Approved App-Revert** | A | `APPROVED_TARGET_REVERTED` (`QuotaReserved=0.0012 PROS`, ledger entry created) | [`0x3a5bd105...6d7b91e`](https://atlantic.pharosscan.xyz/tx/0x3a5bd105acd3e5762f566a4ec0b00d019c04a3cc2c78ae00084fbdfed6d7b91e) |
| **Policy Boundary Check (`ChallengeSponsor`)** | - | `8/8` checks defended (`0 PROS` spent) | `talos fuzz` |
| **Static Lint (`ChallengeSponsor.sol`)** | - | `0` Block-STM / determinism findings | `talos lint` |

---

## Documentation

- **[examples/](./examples/):** Runnable examples (`01-basic-gasless.ts`, `02-express-relayer.ts`, `03-x402-agent.ts`, `04-batch-parallel.ts`)
- **[docs/API_REFERENCE.md](./docs/API_REFERENCE.md):** SDK, CLI, middleware, and MCP API reference
- **[docs/SPEC.md](./docs/SPEC.md):** Protocol constants, architecture, and module specifications
- **[docs/PRD.md](./docs/PRD.md)** & **[docs/ADR.md](./docs/ADR.md):** Requirements and architecture decision records
- **[contracts/PharosRescueVault.sol](./contracts/PharosRescueVault.sol):** Deployed reference contract ([`0x080f...5DA8`](https://atlantic.pharosscan.xyz/address/0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8))
- **[skills/pharos-rescue/SKILL.md](./skills/pharos-rescue/SKILL.md):** Agent skill definition
- **[SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md):** Receipts and fee-attribution write-up

## License

Apache-2.0, see [LICENSE](./LICENSE).
