"""Stablecoin gas quoting (6-decimal USDC) and x402 ERC-20 transfer calldata helpers."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal

from eth_abi import encode as abi_encode
from eth_utils import keccak, to_checksum_address

_SEL_ERC20_TRANSFER = keccak(text="transfer(address,uint256)")[:4]


@dataclass(frozen=True)
class StablecoinGasQuote:
    gas_limit: int
    max_fee_per_gas_wei: int
    gas_cost_pros: float
    base_usd: float
    markup_bps: int
    total_usd: float
    usdc_micro_units: int


def quote_stablecoin_gas(
    *,
    gas_limit: int,
    max_fee_per_gas_wei: int,
    pros_price_usd: float = 0.50,
    markup_bps: int = 1000,
) -> StablecoinGasQuote:
    """Quote a type-0x53 gas reservation in 6-decimal USDC micro-units with exact Decimal math."""
    if gas_limit <= 0 or max_fee_per_gas_wei < 0:
        raise ValueError("gas_limit must be > 0 and max_fee_per_gas_wei >= 0")
    gas_cost_pros = (Decimal(gas_limit) * Decimal(max_fee_per_gas_wei)) / Decimal(10**18)
    base_usd = gas_cost_pros * Decimal(str(pros_price_usd))
    total_usd = base_usd * (Decimal(10_000 + markup_bps) / Decimal(10_000))
    usdc_micro = (
        max(int((total_usd * Decimal(1_000_000)).to_integral_value(rounding=ROUND_CEILING)), 1)
        if total_usd > 0
        else 0
    )
    return StablecoinGasQuote(
        gas_limit=gas_limit,
        max_fee_per_gas_wei=max_fee_per_gas_wei,
        gas_cost_pros=float(gas_cost_pros),
        base_usd=float(base_usd),
        markup_bps=markup_bps,
        total_usd=float(total_usd),
        usdc_micro_units=usdc_micro,
    )


def encode_erc20_transfer(recipient: str, amount_atomic: int) -> str:
    """Encode standard ERC-20 transfer(address,uint256) calldata for x402 gasless settlement."""
    if amount_atomic < 0:
        raise ValueError("amount_atomic cannot be negative")
    addr = to_checksum_address(recipient)
    return "0x" + (_SEL_ERC20_TRANSFER + abi_encode(["address", "uint256"], [addr, amount_atomic])).hex()
