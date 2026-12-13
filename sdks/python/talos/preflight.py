"""6-stage preflight guard and 2x baseFee gas optimizer for Pharos type-0x53 transactions."""

from __future__ import annotations

import math
from dataclasses import dataclass

from eth_abi import decode as abi_decode
from eth_abi import encode as abi_encode
from eth_utils import keccak, to_checksum_address

from .constants import CHALLENGE_DECISION_NAMES, PHAROS_ATLANTIC
from .registry import SponsorRegistryReader, SponsorRegistrySnapshot
from .rpc import PharosRpcClient, PharosRpcError

_CHECK_PAYMENT_SIG = (
    "checkPayment((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))"
)
_SEL_CHECK_PAYMENT = keccak(text=_CHECK_PAYMENT_SIG)[:4]
_SEL_MAX_GAS_LIMIT = keccak(text="maxGasLimitPerTx()")[:4]


@dataclass(frozen=True)
class PreflightStage:
    stage: str
    passed: bool
    code: str
    detail: str


@dataclass(frozen=True)
class GasPlan:
    estimated_gas: int
    gas_limit: int
    max_fee_per_gas: int
    max_priority_fee_per_gas: int
    upfront_reserve_wei: int


@dataclass(frozen=True)
class PreflightDecision:
    approved: bool
    stage: str
    code: str
    reason: str
    saved_quota_burn: bool
    stages: list[PreflightStage]
    registry: SponsorRegistrySnapshot | None = None
    gas_plan: GasPlan | None = None
    sender_nonce: int | None = None
    sender_balance_wei: int | None = None


class SponsorShieldPreflight:
    """6-stage preflight guard preventing wasted sponsor quota and sender-paid declines."""

    def __init__(
        self,
        rpc: PharosRpcClient,
        *,
        buffer_percent: int = 12,
        chain_id: int = PHAROS_ATLANTIC["chain_id"],
    ) -> None:
        self.rpc = rpc
        self.registry = SponsorRegistryReader(rpc)
        self.buffer_percent = buffer_percent
        self.chain_id = chain_id

    def evaluate(
        self,
        *,
        sender: str,
        payer: str,
        to: str,
        data: str = "0x",
        value: int = 0,
        payer_data: str = "0x",
        gas_limit_override: int | None = None,
    ) -> PreflightDecision:
        sender_addr = to_checksum_address(sender)
        payer_addr = to_checksum_address(payer)
        to_addr = to_checksum_address(to)
        stages: list[PreflightStage] = []

        # Stage 1: Sender activation
        nonce_hex = self.rpc.call("eth_getTransactionCount", [sender_addr, "latest"])
        bal_hex = self.rpc.call("eth_getBalance", [sender_addr, "latest"])
        nonce = int(nonce_hex, 16)
        balance_wei = int(bal_hex, 16)

        if nonce == 0 and balance_wei == 0:
            stages.append(
                PreflightStage(
                    stage="SENDER_ACTIVATION",
                    passed=False,
                    code="SENDER_UNACTIVATED",
                    detail="Sender has nonce=0 and balance=0 PROS (rejected by Atlantic v0.19.0).",
                )
            )
            return PreflightDecision(
                approved=False,
                stage="SENDER_ACTIVATION",
                code="SENDER_UNACTIVATED",
                reason="Sender account is unactivated (nonce == 0 and balance == 0).",
                saved_quota_burn=True,
                stages=stages,
                sender_nonce=nonce,
                sender_balance_wei=balance_wei,
            )

        stages.append(
            PreflightStage(
                stage="SENDER_ACTIVATION",
                passed=True,
                code="SENDER_ACTIVE",
                detail=f"Activated (nonce={nonce}, balance={balance_wei / 1e18:.6f} PROS).",
            )
        )

        # Stage 2: SponsorRegistry health
        reg = self.registry.read_sponsor(payer_addr)
        if reg.is_exiting:
            stages.append(
                PreflightStage(
                    stage="REGISTRY_HEALTH",
                    passed=False,
                    code="TX_SPONSOR_WITHDRAW_PENDING",
                    detail=f"Sponsor has pending withdrawal of {reg.withdraw_pending_amount_wei / 1e18:.4f} PROS.",
                )
            )
            return PreflightDecision(
                approved=False,
                stage="REGISTRY_HEALTH",
                code="TX_SPONSOR_WITHDRAW_PENDING",
                reason="Sponsor has a pending withdrawal and cannot sponsor new transactions.",
                saved_quota_burn=True,
                stages=stages,
                registry=reg,
                sender_nonce=nonce,
                sender_balance_wei=balance_wei,
            )

        if not reg.above_water_level:
            stages.append(
                PreflightStage(
                    stage="REGISTRY_HEALTH",
                    passed=False,
                    code="TX_SPONSOR_BELOW_WATER_LEVEL",
                    detail=f"Locked {reg.locked_balance_wei / 1e18:.4f} PROS < water level {reg.estimated_water_level_wei / 1e18:.4f} PROS.",
                )
            )
            return PreflightDecision(
                approved=False,
                stage="REGISTRY_HEALTH",
                code="TX_SPONSOR_BELOW_WATER_LEVEL",
                reason="Sponsor vault is below protocol water level.",
                saved_quota_burn=True,
                stages=stages,
                registry=reg,
                sender_nonce=nonce,
                sender_balance_wei=balance_wei,
            )

        stages.append(
            PreflightStage(
                stage="REGISTRY_HEALTH",
                passed=True,
                code="VAULT_HEALTHY",
                detail=f"Locked {reg.locked_balance_wei / 1e18:.4f} PROS, cap {reg.max_gas_price_wei / 1e9:.1f} gwei, no exit.",
            )
        )

        # Fee sizing (2x baseFeePerGas clamped to sponsor maxGasPrice)
        latest_block = self.rpc.call("eth_getBlockByNumber", ["latest", False]) or {}
        base_fee_hex = latest_block.get("baseFeePerGas")
        if base_fee_hex:
            base_fee = int(base_fee_hex, 16)
            max_priority = min(base_fee, 1_000_000_000)
            max_fee = max(base_fee * 2, max_priority)
        else:
            gas_price = int(self.rpc.call("eth_gasPrice", []), 16)
            max_priority = min(gas_price, 1_000_000_000)
            max_fee = gas_price

        if reg.max_gas_price_wei > 0 and max_fee > reg.max_gas_price_wei:
            max_fee = reg.max_gas_price_wei
            max_priority = min(max_priority, max_fee)

        # Stage 3: Advisory policy preview (ChallengeSponsor.checkPayment if exposed)
        policy_gas_cap = 300_000
        try:
            cap_raw = self.rpc.call(
                "eth_call", [{"to": payer_addr, "data": "0x" + _SEL_MAX_GAS_LIMIT.hex()}, "latest"]
            )
            if isinstance(cap_raw, str) and len(cap_raw) > 2:
                policy_gas_cap = int(abi_decode(["uint64"], bytes.fromhex(cap_raw[2:]))[0])
        except PharosRpcError:
            pass

        preview_gas = gas_limit_override if gas_limit_override is not None else min(100_000, policy_gas_cap)
        data_bytes = bytes.fromhex(data[2:]) if data.startswith("0x") and len(data) > 2 else b""
        payer_data_bytes = (
            bytes.fromhex(payer_data[2:]) if payer_data.startswith("0x") and len(payer_data) > 2 else b""
        )

        try:
            ctx_encoded = abi_encode(
                ["(uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes)"],
                [
                    (
                        self.chain_id,
                        sender_addr,
                        nonce,
                        preview_gas,
                        max_fee,
                        max_priority,
                        [(to_addr, value, data_bytes)],
                        payer_data_bytes,
                    )
                ],
            )
            cp_raw = self.rpc.call(
                "eth_call",
                [{"to": payer_addr, "data": "0x" + (_SEL_CHECK_PAYMENT + ctx_encoded).hex()}, "latest"],
            )
            if isinstance(cp_raw, str) and len(cp_raw) > 2:
                dec_idx, _reserve_wei, rem_wei = abi_decode(
                    ["uint8", "uint256", "uint256"], bytes.fromhex(cp_raw[2:])
                )
                dec_name = (
                    CHALLENGE_DECISION_NAMES[dec_idx]
                    if 0 <= dec_idx < len(CHALLENGE_DECISION_NAMES)
                    else f"Decision({dec_idx})"
                )
                if dec_idx != 0:
                    code = f"POLICY_{dec_name.upper()}"
                    stages.append(
                        PreflightStage(
                            stage="POLICY_CHECK",
                            passed=False,
                            code=code,
                            detail=f"checkPayment declined: {dec_name} (remaining={rem_wei / 1e18:.6f} PROS).",
                        )
                    )
                    return PreflightDecision(
                        approved=False,
                        stage="POLICY_CHECK",
                        code=code,
                        reason=f"Sponsor policy declined: {dec_name}.",
                        saved_quota_burn=True,
                        stages=stages,
                        registry=reg,
                        sender_nonce=nonce,
                        sender_balance_wei=balance_wei,
                    )
                stages.append(
                    PreflightStage(
                        stage="POLICY_CHECK",
                        passed=True,
                        code="POLICY_APPROVED",
                        detail=f"checkPayment approved (remaining={rem_wei / 1e18:.6f} PROS).",
                    )
                )
        except PharosRpcError:
            stages.append(
                PreflightStage(
                    stage="POLICY_CHECK",
                    passed=True,
                    code="POLICY_NO_PREVIEW_METHOD",
                    detail="Sponsor does not expose checkPayment(); proceeding to simulation.",
                )
            )

        # Stage 4 & 5: Gas estimation + 0x53 eth_call simulation
        estimate_tx = {
            "from": sender_addr,
            "to": to_addr,
            "data": data,
            "value": hex(value),
            "payer": payer_addr,
            "payerData": payer_data,
            "gas": hex(gas_limit_override if gas_limit_override is not None else policy_gas_cap),
            "maxFeePerGas": hex(max_fee),
            "maxPriorityFeePerGas": hex(max_priority),
        }
        try:
            est_hex = self.rpc.call("eth_estimateGas", [estimate_tx])
            est_gas = int(est_hex, 16)
        except PharosRpcError as exc:
            stages.append(
                PreflightStage(
                    stage="GAS_OPTIMIZATION",
                    passed=False,
                    code="ESTIMATE_GAS_REVERTED",
                    detail=str(exc),
                )
            )
            return PreflightDecision(
                approved=False,
                stage="GAS_OPTIMIZATION",
                code="ESTIMATE_GAS_REVERTED",
                reason=f"Target or sponsor reverted during gas estimation: {exc}",
                saved_quota_burn=True,
                stages=stages,
                registry=reg,
                sender_nonce=nonce,
                sender_balance_wei=balance_wei,
            )

        tight_gas = (
            gas_limit_override
            if gas_limit_override is not None
            else math.ceil(est_gas * (100 + self.buffer_percent) / 100)
        )
        gas_plan = GasPlan(
            estimated_gas=est_gas,
            gas_limit=tight_gas,
            max_fee_per_gas=max_fee,
            max_priority_fee_per_gas=max_priority,
            upfront_reserve_wei=tight_gas * max_fee,
        )
        stages.append(
            PreflightStage(
                stage="GAS_OPTIMIZATION",
                passed=True,
                code="GAS_OPTIMIZED",
                detail=f"est={est_gas}, tightGas={tight_gas} (+{self.buffer_percent}%), reserve={gas_plan.upfront_reserve_wei / 1e18:.9f} PROS.",
            )
        )

        # Stage 6: Full 0x53 eth_call simulation
        sim_tx = dict(estimate_tx, gas=hex(tight_gas))
        try:
            self.rpc.call("eth_call", [sim_tx, "latest"])
        except PharosRpcError as exc:
            stages.append(
                PreflightStage(
                    stage="EXECUTION_SIMULATION",
                    passed=False,
                    code="EXECUTION_REVERTED",
                    detail=str(exc),
                )
            )
            return PreflightDecision(
                approved=False,
                stage="EXECUTION_SIMULATION",
                code="EXECUTION_REVERTED",
                reason=f"Full 0x53 simulation reverted: {exc}",
                saved_quota_burn=True,
                stages=stages,
                registry=reg,
                gas_plan=gas_plan,
                sender_nonce=nonce,
                sender_balance_wei=balance_wei,
            )

        stages.append(
            PreflightStage(
                stage="EXECUTION_SIMULATION",
                passed=True,
                code="SIMULATION_SUCCEEDED",
                detail="Full 0x53 sponsored eth_call succeeded with zero revert.",
            )
        )

        return PreflightDecision(
            approved=True,
            stage="READY",
            code="PREFLIGHT_APPROVED",
            reason="All preflight firewall stages passed. Safe to sign and broadcast.",
            saved_quota_burn=False,
            stages=stages,
            registry=reg,
            gas_plan=gas_plan,
            sender_nonce=nonce,
            sender_balance_wei=balance_wei,
        )
