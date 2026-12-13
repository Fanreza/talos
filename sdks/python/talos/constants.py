"""Pharos Atlantic Testnet v0.19.0 protocol constants and ABI selectors."""

from __future__ import annotations

PHAROS_ATLANTIC = {
    "chain_id": 688689,
    "chain_id_hex": "0xa8231",
    "token_symbol": "PROS",
    "default_rpc_url": "https://atlantic.dplabs-internal.com",
    "explorer_url": "https://atlantic.pharosscan.xyz",
    "contracts": {
        "sponsor_registry": "0x6971878d08a820dcd2ac83a879752788ade4f6c5",
        "challenge_sponsor": "0xfa219F1493D5ee63cEbC266327E40F0A299D431B",
        "reference_app": "0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983",
        "faucet_sponsor": "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356",
        "targeted_sponsor": "0x78e4F60a08118F57b63f063bAC296cC38a4adA66",
    },
    "water_level_gas_units": 20_000_000_000,
}

TX_TYPE_SPONSORED = 0x53
PAYER_AUTH_MAGIC = 0x00

WILLPAY_SELECTOR = "0x1e0cf379"
ERC165_INTERFACE_ID = "0x01ffc9a7"
ERC165_INVALID_ID = "0xffffffff"
REFERENCE_RUN_SELECTOR = "0xa444f5e9"

# Event topic: QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)
QUOTA_RESERVED_SIG = "QuotaReserved(address,uint64,uint256,uint256)"

CHALLENGE_DECISION_NAMES: tuple[str, ...] = (
    "Approved",
    "Paused",
    "WrongChain",
    "SenderMismatch",
    "NotSingleCall",
    "WrongTarget",
    "NonZeroValue",
    "WrongSelector",
    "GasLimitTooHigh",
    "InsufficientBudget",
)

SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
SECP256K1_HALF_N = SECP256K1_N // 2
UINT64_MAX = (1 << 64) - 1
