---
name: talos
description: Use the talos SDK, CLI, and talos-mcp server to lint willPay contracts for Block-STM parallelism, red-team fuzz sponsors, preflight and route native type-0x53 sponsored transactions, bridge x402 AI payments, and diagnose fee attribution on Pharos Atlantic Testnet (chain ID 688689).
---

# `talos` Agent Skill (Pharos Type-0x53)

## Live Atlantic Contracts (Chain ID `688689`)
- `SponsorRegistry`: `0x6971878d08a820dcd2ac83a879752788ade4f6c5`
- `ChallengeSponsor`: `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`
- `FaucetSponsor`: `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`
- `TargetedSponsor`: `0x78e4F60a08118F57b63f063bAC296cC38a4adA66`
- `ReferenceApp`: `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`
- `PharosRescueVault`: `0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8`

## CLI Quick Reference
```bash
npx talos doctor
npx talos report <sponsorAddr>
npx talos lint <Sponsor.sol>
npx talos fuzz <sponsorAddr>
npx talos diff <txHashA> <txHashB>
npx talos decode <raw0x53Hex>
npx talos quote-usdc --gas 50000 --gwei 2
npx talos preflight --sender <addr> --run 1
npx talos route --sender <addr> --run 1
npx talos diagnose <txHash>
npx talos reconcile <txHash...> --md
npx talos watch <sponsorAddr>
```

## MCP Server (`talos-mcp`)
Exposes 8 tools: `pharos_audit_sponsor`, `pharos_preflight_0x53`, `pharos_route_sponsor`, `pharos_diagnose_tx`, `pharos_fuzz_sponsor`, `pharos_lint_sponsor_sol`, `pharos_quote_usdc`, `pharos_scan_rescue`.
