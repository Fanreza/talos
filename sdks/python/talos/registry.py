"""Read-only SponsorRegistry vault inspector for Pharos Atlantic."""

from __future__ import annotations

from dataclasses import dataclass

from eth_abi import decode as abi_decode
from eth_abi import encode as abi_encode
from eth_utils import keccak, to_checksum_address

from .constants import PHAROS_ATLANTIC
from .rpc import PharosRpcClient


def _selector(sig: str) -> bytes:
    return keccak(text=sig)[:4]


_SEL_LOCKED_BALANCE = _selector("lockedBalanceOf(address)")
_SEL_MAX_GAS_PRICE = _selector("maxGasPriceOf(address)")
_SEL_WITHDRAWAL_OF = _selector("withdrawalOf(address)")
_SEL_WITHDRAW_DELAY = _selector("getWithdrawDelayBlocks()")


@dataclass(frozen=True)
class SponsorRegistrySnapshot:
    sponsor: str
    code_bytes: int
    is_contract_payer: bool
    locked_balance_wei: int
    max_gas_price_wei: int
    withdraw_pending_amount_wei: int
    withdraw_ready_block: int
    withdraw_delay_blocks: int
    is_exiting: bool
    estimated_water_level_wei: int
    headroom_wei: int
    above_water_level: bool


class SponsorRegistryReader:
    """Reads live SponsorRegistry vault state for any sponsor address."""

    def __init__(
        self,
        rpc: PharosRpcClient,
        registry_address: str = PHAROS_ATLANTIC["contracts"]["sponsor_registry"],
    ) -> None:
        self.rpc = rpc
        self.registry_address = to_checksum_address(registry_address)

    def _call_registry(self, calldata: bytes) -> bytes:
        res = self.rpc.call(
            "eth_call",
            [{"to": self.registry_address, "data": "0x" + calldata.hex()}, "latest"],
        )
        cleaned = res[2:] if isinstance(res, str) and res.startswith("0x") else ""
        return bytes.fromhex(cleaned) if cleaned else b""

    def read_sponsor(self, sponsor_address: str) -> SponsorRegistrySnapshot:
        sponsor = to_checksum_address(sponsor_address)
        addr_arg = abi_encode(["address"], [sponsor])

        code_hex = self.rpc.call("eth_getCode", [sponsor, "latest"]) or "0x"
        code_bytes = max((len(code_hex) - 2) // 2, 0) if code_hex.startswith("0x") else 0

        locked_raw = self._call_registry(_SEL_LOCKED_BALANCE + addr_arg)
        max_gas_raw = self._call_registry(_SEL_MAX_GAS_PRICE + addr_arg)
        withdraw_raw = self._call_registry(_SEL_WITHDRAWAL_OF + addr_arg)
        delay_raw = self._call_registry(_SEL_WITHDRAW_DELAY)

        locked_wei = int(abi_decode(["uint256"], locked_raw)[0]) if locked_raw else 0
        max_gas_wei = int(abi_decode(["uint256"], max_gas_raw)[0]) if max_gas_raw else 0
        if withdraw_raw:
            w_amount, w_ready = abi_decode(["uint256", "uint256"], withdraw_raw)
            withdraw_amount_wei = int(w_amount)
            withdraw_ready_block = int(w_ready)
        else:
            withdraw_amount_wei = 0
            withdraw_ready_block = 0
        delay_blocks = int(abi_decode(["uint256"], delay_raw)[0]) if delay_raw else 256

        water_level_wei = PHAROS_ATLANTIC["water_level_gas_units"] * max_gas_wei
        headroom_wei = locked_wei - water_level_wei

        return SponsorRegistrySnapshot(
            sponsor=sponsor,
            code_bytes=code_bytes,
            is_contract_payer=code_bytes > 0,
            locked_balance_wei=locked_wei,
            max_gas_price_wei=max_gas_wei,
            withdraw_pending_amount_wei=withdraw_amount_wei,
            withdraw_ready_block=withdraw_ready_block,
            withdraw_delay_blocks=delay_blocks,
            is_exiting=withdraw_amount_wei > 0,
            estimated_water_level_wei=water_level_wei,
            headroom_wei=headroom_wei,
            above_water_level=locked_wei >= water_level_wei,
        )
