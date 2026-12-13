# Submission Proof: Pharos Sponsor Shield (Track 2)

**Generated At:** 2026-12-13T15:20:48.871Z  
**Network:** Pharos Atlantic Testnet (Chain ID `688689`)  
**ChallengeSponsor:** `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`  
**ReferenceApp:** `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`  
**SponsorRegistry:** `0x6971878d08a820dcd2ac83a879752788ade4f6c5`

---

## 1. Account & Quota Snapshots (Before vs. After)

| Slot | Address | Before Block | Before Balance (PROS) | Before Quota (PROS) | After Block | After Balance (PROS) | After Quota (PROS) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **A** | `0x25fB52EE1942a3EfEF1732C8125ef953bc475B46` | 34569016 | 0.019979 | 0.02 | 34569041 | 0.019979 | 0.0188 |
| **B** | `0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9` | 34569016 | 0.019979 | 0.01 | 34569042 | 0.019979 | 0.00950088 |
| **C** | `0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C` | 34569016 | 0.019979 | 0.0 | 34569043 | 0.019921776 | 0.0 |

---

## 2. Preflight & Router Boundaries (0 PROS Burned)

- **Boundary 1A (Preflight Blocks App-Revert `run(0)`):** `approved=false`, stage `GAS_OPTIMIZATION`, code `TARGET_EXECUTION_REVERT`. Reason: Target call reverted during sponsored eth_estimateGas. Blocked to protect sponsor quota.
- **Boundary 1B (Preflight Blocks Gas Bloat `400,000`):** `approved=false`, stage `POLICY_CHECK`, code `POLICY_GASLIMITTOOHIGH`. Reason: ChallengeSponsor.checkPayment declined: GasLimitTooHigh (remaining=0.02 PROS).
- **Boundary 2 (Multi-Sponsor Router Failover on Account C):** `routed=true`, `failedOver=true`. Primary sponsor ChallengeSponsor failed (POLICY_INSUFFICIENTBUDGET); automatically failed over to FaucetSponsor.

---

## 3. On-Chain Control & Boundary Receipts

### Control Transaction: Account B Clean Success (run(1))
- **Tx Hash:** [`0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f`](https://atlantic.pharosscan.xyz/tx/0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f)
- **Block / Index:** `#34569029` (txIndex `0`)
- **Type / Status:** `0x53` / `SUCCESS`
- **Classification:** `SPONSORED_SUCCESS`
- **Gas:** `gasLimit=49912`, `gasUsed=34266`, `effectiveGasPrice=2.0 gwei`
- **Fee Accounting:** Upfront Reserve = `0.00049912 PROS`, Actual Settled = `0.000068532 PROS`, Phantom Burn = `0.000430588 PROS`
- **Sender Balance Delta:** `0.0 PROS` (`senderPaidGas=false`)
- **QuotaReserved Log:** `reserved=0.00049912 PROS, remaining=0.00950088 PROS`
- **Sponsor Budget Delta (Block N-1 -> N):** `0.01 -> 0.00950088 PROS`
- **Attribution Summary:** Sponsor (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) covered 0.000068532 PROS gas; sender balance unchanged.

### Boundary 3: Account C Unauthorized Decline (run(1), Zero Quota)
- **Tx Hash:** [`0xd6b69b33fcd728bcc49fe3ea09b8c4ef033d5ecdbd4a1eca85eb493fe3bd4ce2`](https://atlantic.pharosscan.xyz/tx/0xd6b69b33fcd728bcc49fe3ea09b8c4ef033d5ecdbd4a1eca85eb493fe3bd4ce2)
- **Block / Index:** `#34569034` (txIndex `0`)
- **Type / Status:** `0x53` / `REVERTED`
- **Classification:** `SPONSOR_POLICY_DECLINED`
- **Gas:** `gasLimit=80000`, `gasUsed=28612`, `effectiveGasPrice=2.0 gwei`
- **Fee Accounting:** Upfront Reserve = `0.0008 PROS`, Actual Settled = `0.000057224 PROS`, Phantom Burn = `0.000742776 PROS`
- **Sender Balance Delta:** `-0.000057224 PROS` (`senderPaidGas=true`)
- **QuotaReserved Log:** `None (willPay declined)`
- **Sponsor Budget Delta (Block N-1 -> N):** `0.0 -> 0.0 PROS`
- **Attribution Summary:** Sponsor declined willPay (no QuotaReserved log, budget unchanged). Included with status 0x0; sender paid 0.000057224 PROS gas.

### Boundary 4: Account A Approved App-Revert Quota Burn (run(0), Preflight Bypassed)
- **Tx Hash:** [`0x3a5bd105acd3e5762f566a4ec0b00d019c04a3cc2c78ae00084fbdfed6d7b91e`](https://atlantic.pharosscan.xyz/tx/0x3a5bd105acd3e5762f566a4ec0b00d019c04a3cc2c78ae00084fbdfed6d7b91e)
- **Block / Index:** `#34569039` (txIndex `0`)
- **Type / Status:** `0x53` / `REVERTED`
- **Classification:** `APPROVED_TARGET_REVERTED`
- **Gas:** `gasLimit=120000`, `gasUsed=34233`, `effectiveGasPrice=2.0 gwei`
- **Fee Accounting:** Upfront Reserve = `0.0012 PROS`, Actual Settled = `0.000068466 PROS`, Phantom Burn = `0.001131534 PROS`
- **Sender Balance Delta:** `0.0 PROS` (`senderPaidGas=false`)
- **QuotaReserved Log:** `reserved=0.0012 PROS, remaining=0.0188 PROS`
- **Sponsor Budget Delta (Block N-1 -> N):** `0.02 -> 0.0188 PROS`
- **Attribution Summary:** Sponsor approved willPay (QuotaReserved=0.0012 PROS), but target reverted. Sponsor paid 0.000068466 PROS and quota was burned.


---

## 4. Fee-Attribution & Off-Chain Revert Compensation Ledger

## Off-Chain Revert Compensation & Phantom-Burn Ledger

| Tx Hash | Classification | Upfront Reserve (PROS) | Actual Settled (PROS) | Phantom Burn (PROS) | Revert Compensation (PROS) |
| :--- | :--- | ---: | ---: | ---: | ---: |
| `0x504cd21b9b9f...` | `SPONSORED_SUCCESS` | 0.00049912 | 0.000068532 | 0.000430588 | 0.0 |
| `0xd6b69b33fcd7...` | `SPONSOR_POLICY_DECLINED` | 0.0008 | 0.000057224 | 0.000742776 | 0.0 |
| `0x3a5bd105acd3...` | `APPROVED_TARGET_REVERTED` | 0.0012 | 0.000068466 | 0.001131534 | 0.0012 |
| **TOTAL (3 txs)** | 1 revert refund(s) | **0.00249912** | **0.000194222** | **0.002304898** | **0.0012** |

### Key Protocol Distinction Proven
1. **Sponsored Success (Control B):** Sponsor covers gas via `SponsorRegistry`; `QuotaReserved` log is emitted; sender balance delta is `0 PROS`.
2. **Sponsor Policy Decline (Boundary 3, Account C):** Included on-chain with `status: 0x0`, **zero** `QuotaReserved` log, sponsor budget unchanged, and **sender pays its own gas**.
3. **Approved App-Revert (Boundary 4, Account A):** Included on-chain with `status: 0x0`, **`QuotaReserved` log IS emitted**, sponsor budget decreases by `gasLimit * maxFeePerGas`, and sponsor settles `gasUsed * effectiveGasPrice`. Running `SponsorShieldPreflight` beforehand (Boundary 1A) prevents this burn completely, and `buildCompensationLedger` computes the exact off-chain compensation amount if an unguarded revert occurs.

---

## 5. Live End-to-End Zero-Gas Rescue Proof (`PharosRescueVault` on Atlantic)

To prove the full consumer rescue workflow live on-chain (not simulated against `ReferenceApp`), `contracts/PharosRescueVault.sol` was deployed to Pharos Atlantic Testnet and verified with a live 0-PROS gasless `emergencyRevoke()` via `FaucetSponsor`:

- **Deployed Contract (`PharosRescueVault`):** [`0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8`](https://atlantic.pharosscan.xyz/address/0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8)
- **Deploy Tx:** [`0x37e501ad684bc6992ccce5a0ea9e1a0c4d6d8d0b41e715ac9fa1c6fd6cc56bd4`](https://atlantic.pharosscan.xyz/tx/0x37e501ad684bc6992ccce5a0ea9e1a0c4d6d8d0b41e715ac9fa1c6fd6cc56bd4)
- **Live 0-PROS Gasless `0x53` `emergencyRevoke(0x0000...dEaD)`:** [`0x72adf2f4fab153c5aa074951eb56bb1a709db7ea1e4e2c8e2b3d23227b8f983c`](https://atlantic.pharosscan.xyz/tx/0x72adf2f4fab153c5aa074951eb56bb1a709db7ea1e4e2c8e2b3d23227b8f983c)
- **Result:** On-chain `allowance(victim, attacker)` dropped from **`UNLIMITED (2^256 - 1)` -> `0`**, `rescueCount` incremented to `1`, `classification = SPONSORED_SUCCESS` (`gasUsed = 69,334`), and **victim native balance delta = `0.0 PROS`**.
- **Raw Evidence:** `evidence/rescue-vault-deployment.json`
