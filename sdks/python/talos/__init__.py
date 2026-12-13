"""talos Python SDK for Pharos native type-0x53 sponsored transactions."""

from .codec import (
    DecodedSponsoredTransaction,
    SignedSponsoredTransaction,
    SponsoredTransactionInput,
    compute_eoa_payer_auth_digest,
    compute_sponsored_signing_hash,
    decode_sponsored_transaction,
    sign_eoa_payer_authorization,
    sign_sponsored_transaction,
    verify_eoa_payer_authorization,
)
from .constants import (
    CHALLENGE_DECISION_NAMES,
    PHAROS_ATLANTIC,
    REFERENCE_RUN_SELECTOR,
    TX_TYPE_SPONSORED,
    WILLPAY_SELECTOR,
)
from .forensics import ForensicsReport, ReceiptForensics
from .payments import StablecoinGasQuote, encode_erc20_transfer, quote_stablecoin_gas
from .preflight import GasPlan, PreflightDecision, PreflightStage, SponsorShieldPreflight
from .registry import SponsorRegistryReader, SponsorRegistrySnapshot
from .router import (
    GaslessCircuitBreaker,
    MultiSponsorRouter,
    RouteAttempt,
    RouteResult,
    SponsorRouteCandidate,
)
from .rpc import PharosRpcClient, PharosRpcError, redact_rpc_url

__version__ = "1.5.0"

__all__ = [
    "__version__",
    "PHAROS_ATLANTIC",
    "TX_TYPE_SPONSORED",
    "WILLPAY_SELECTOR",
    "REFERENCE_RUN_SELECTOR",
    "CHALLENGE_DECISION_NAMES",
    "PharosRpcClient",
    "PharosRpcError",
    "redact_rpc_url",
    "SponsoredTransactionInput",
    "SignedSponsoredTransaction",
    "DecodedSponsoredTransaction",
    "compute_sponsored_signing_hash",
    "sign_sponsored_transaction",
    "decode_sponsored_transaction",
    "compute_eoa_payer_auth_digest",
    "sign_eoa_payer_authorization",
    "verify_eoa_payer_authorization",
    "SponsorRegistrySnapshot",
    "SponsorRegistryReader",
    "PreflightStage",
    "GasPlan",
    "PreflightDecision",
    "SponsorShieldPreflight",
    "SponsorRouteCandidate",
    "RouteAttempt",
    "RouteResult",
    "MultiSponsorRouter",
    "GaslessCircuitBreaker",
    "ForensicsReport",
    "ReceiptForensics",
    "StablecoinGasQuote",
    "quote_stablecoin_gas",
    "encode_erc20_transfer",
]
