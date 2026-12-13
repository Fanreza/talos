"""4-way receipt forensics and fee attribution for Pharos type-0x53 transactions."""

from __future__ import annotations

from dataclasses import dataclass

from eth_utils import keccak, to_checksum_address

from .constants import QUOTA_RESERVED_SIG
from .rpc import PharosRpcClient

_QUOTA_RESERVED_TOPIC = "0x" + keccak(text=QUOTA_RESERVED_SIG).hex()


@dataclass(frozen=True)
class ForensicsReport:
    tx_hash: str
    tx_type: int
    block_number: int
    status: int
    sender: str
    payer: str | None
    classification: str
    gas_limit: int
    gas_used: int
    effective_gas_price_wei: int
    upfront_reserve_wei: int
    actual_settled_wei: int
    phantom_quota_burn_wei: int
    sender_balance_delta_wei: int
    quota_reserved_logged: bool
    recommended_compensation_wei: int


class ReceiptForensics:
    """Distinguishes SPONSORED_SUCCESS, SPONSOR_POLICY_DECLINED, APPROVED_TARGET_REVERTED, and NON_SPONSORED."""

    def __init__(self, rpc: PharosRpcClient) -> None:
        self.rpc = rpc

    def diagnose(self, tx_hash: str) -> ForensicsReport:
        tx = self.rpc.call("eth_getTransactionByHash", [tx_hash])
        if not tx:
            raise ValueError(f"Transaction not found: {tx_hash}")
        receipt = self.rpc.call("eth_getTransactionReceipt", [tx_hash])
        if not receipt:
            raise ValueError(f"Transaction receipt not yet mined: {tx_hash}")

        tx_type = int(tx.get("type", "0x0"), 16)
        block_num = int(receipt["blockNumber"], 16)
        status = int(receipt["status"], 16)
        sender = to_checksum_address(tx["from"])
        payer = to_checksum_address(tx["payer"]) if tx.get("payer") else None

        gas_limit = int(tx["gas"], 16)
        gas_used = int(receipt["gasUsed"], 16)
        eff_price = int(receipt.get("effectiveGasPrice", tx.get("maxFeePerGas", "0x0")), 16)
        max_fee = int(tx.get("maxFeePerGas", hex(eff_price)), 16)

        logs = receipt.get("logs", [])
        quota_logged = any(
            isinstance(log.get("topics"), list)
            and len(log["topics"]) > 0
            and str(log["topics"][0]).lower() == _QUOTA_RESERVED_TOPIC.lower()
            for log in logs
        )

        prev_block_hex = hex(max(block_num - 1, 0))
        curr_block_hex = hex(block_num)
        bal_before = int(self.rpc.call("eth_getBalance", [sender, prev_block_hex]), 16)
        bal_after = int(self.rpc.call("eth_getBalance", [sender, curr_block_hex]), 16)
        sender_delta = bal_after - bal_before

        upfront_reserve = gas_limit * max_fee
        actual_settled = gas_used * eff_price
        phantom_burn = max(upfront_reserve - actual_settled, 0)

        if tx_type != 0x53:
            classification = "NON_SPONSORED"
        elif status == 1:
            classification = "SPONSORED_SUCCESS"
        elif quota_logged or sender_delta == 0:
            classification = "APPROVED_TARGET_REVERTED"
        else:
            classification = "SPONSOR_POLICY_DECLINED"

        compensation_wei = upfront_reserve if classification == "APPROVED_TARGET_REVERTED" else 0

        return ForensicsReport(
            tx_hash=tx_hash,
            tx_type=tx_type,
            block_number=block_num,
            status=status,
            sender=sender,
            payer=payer,
            classification=classification,
            gas_limit=gas_limit,
            gas_used=gas_used,
            effective_gas_price_wei=eff_price,
            upfront_reserve_wei=upfront_reserve,
            actual_settled_wei=actual_settled,
            phantom_quota_burn_wei=phantom_burn,
            sender_balance_delta_wei=sender_delta,
            quota_reserved_logged=quota_logged,
            recommended_compensation_wei=compensation_wei,
        )
