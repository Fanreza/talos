---
name: pharos-rescue-shield
description: Use PharosRescue and Sponsor Shield SDK/CLI to preflight, route, audit, and execute native type-0x53 gasless transactions and zero-PROS emergency wallet revokes on Pharos Atlantic Testnet (chain ID 688689).
---

# PharosRescue & Sponsor Shield Agent Skill

## When to Use
- Before signing or broadcasting any Pharos type-`0x53` sponsored transaction (prevents app-level revert quota burn and gas bloat).
- When routing `0x53` transactions across multiple sponsors with automatic failover (`ChallengeSponsor`, `FaucetSponsor`, `TargetedSponsor`).
- When rescuing a compromised or 0-PROS EOA via `PharosRescueVault.emergencyRevoke(attacker)` or `rescueTransfer(coldVault, amount)`.
- When auditing `SponsorRegistry` vaults or reconciling fee attribution and off-chain revert compensation ledgers.

## Live Atlantic Contracts (Chain ID `688689`)
- `PharosRescueVault`: `0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8`
- `SponsorRegistry`: `0x6971878d08a820dcd2ac83a879752788ade4f6c5`
- `ChallengeSponsor`: `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`
- `FaucetSponsor`: `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`
- `TargetedSponsor`: `0x78e4F60a08118F57b63f063bAC296cC38a4adA66`
- `ReferenceApp`: `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`

## CLI Commands
```bash
npm run shield -- audit-sponsor <sponsorAddr>
npm run shield -- preflight --sender <addr> --run 1
npm run shield -- route --sender <addr> --run 1
npm run shield -- diagnose <0x_tx_hash>
npm run shield -- reconcile <0x_tx_hash...> --md
npm run shield -- watch <sponsorAddr>
npm run verify              # Safe dry-run
npm run verify -- --broadcast
```
