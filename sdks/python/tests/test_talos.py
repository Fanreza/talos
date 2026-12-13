"""Unit tests for the talos Python SDK (offline deterministic + EIP-2718 0x53 test vectors)."""

from __future__ import annotations

from typing import Any

import pytest
from eth_abi import encode as abi_encode
from eth_account import Account
from eth_utils import keccak

from talos import (
    PHAROS_ATLANTIC,
    GaslessCircuitBreaker,
    MultiSponsorRouter,
    ReceiptForensics,
    SponsoredTransactionInput,
    SponsorRouteCandidate,
    SponsorShieldPreflight,
    compute_eoa_payer_auth_digest,
    decode_sponsored_transaction,
    encode_erc20_transfer,
    quote_stablecoin_gas,
    redact_rpc_url,
    sign_eoa_payer_authorization,
    sign_sponsored_transaction,
    verify_eoa_payer_authorization,
)
from talos.constants import QUOTA_RESERVED_SIG, SECP256K1_HALF_N, UINT64_MAX

OFFICIAL_0X53_VECTOR = (
    "0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508"
    "b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d"
    "40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d021"
    "4d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf0260791"
    "29a9393da5d5171ab398a1d441eb"
)


class MockRpc:
    def __init__(self, handlers: dict[str, Any]) -> None:
        self.handlers = handlers

    def call(self, method: str, params: list[Any] | None = None) -> Any:
        params = params or []
        fn = self.handlers.get(method)
        if callable(fn):
            return fn(params)
        return fn


def test_official_eip2718_0x53_vector() -> None:
    decoded = decode_sponsored_transaction(OFFICIAL_0X53_VECTOR)
    assert decoded.tx_type == 0x53
    assert decoded.hash == "0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe"
    assert decoded.chain_id == 1337
    assert decoded.sender.lower() == "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a"
    assert decoded.payer.lower() == "0x1563915e194d8cfba1943570603f7606a3115508"
    assert decoded.gas_limit == 50000
    assert decoded.to is None
    assert decoded.data == "0x6000"


def test_official_eoa_payer_auth_digest_vector() -> None:
    digest = compute_eoa_payer_auth_digest(
        chain_id=1337,
        sender="0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A",
        nonce=0,
        max_priority_fee_per_gas=1,
        max_fee_per_gas=10,
        gas_limit=50000,
    )
    assert "0x" + digest.hex() == "0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143"


def test_sign_and_decode_roundtrip() -> None:
    acct = Account.create()
    tx = SponsoredTransactionInput(
        chain_id=PHAROS_ATLANTIC["chain_id"],
        nonce=2,
        max_priority_fee_per_gas=1_000_000_000,
        max_fee_per_gas=2_000_000_000,
        gas_limit=49_912,
        to=PHAROS_ATLANTIC["contracts"]["reference_app"],
        value=0,
        data="0xa444f5e90000000000000000000000000000000000000000000000000000000000000001",
        payer=PHAROS_ATLANTIC["contracts"]["challenge_sponsor"],
    )
    signed = sign_sponsored_transaction(tx, acct.key)
    assert signed.raw.startswith("0x53")
    decoded = decode_sponsored_transaction(signed.raw)
    assert decoded.hash == signed.hash
    assert decoded.sender == acct.address
    assert decoded.payer.lower() == PHAROS_ATLANTIC["contracts"]["challenge_sponsor"].lower()
    assert decoded.gas_limit == 49_912


def test_security_bounds_and_eip2_low_s() -> None:
    acct = Account.create()
    payer_acct = Account.create()

    with pytest.raises(ValueError, match="uint64"):
        sign_sponsored_transaction(
            SponsoredTransactionInput(
                chain_id=688689,
                nonce=UINT64_MAX + 1,
                max_priority_fee_per_gas=1,
                max_fee_per_gas=2,
                gas_limit=50000,
                to=PHAROS_ATLANTIC["contracts"]["reference_app"],
                value=0,
                data="0x",
                payer=payer_acct.address,
            ),
            acct.key,
        )

    with pytest.raises(ValueError, match="max_fee_per_gas"):
        sign_sponsored_transaction(
            SponsoredTransactionInput(
                chain_id=688689,
                nonce=0,
                max_priority_fee_per_gas=10,
                max_fee_per_gas=5,
                gas_limit=50000,
                to=PHAROS_ATLANTIC["contracts"]["reference_app"],
                value=0,
                data="0x",
                payer=payer_acct.address,
            ),
            acct.key,
        )

    # Valid EOA payer auth roundtrip
    auth_hex = sign_eoa_payer_authorization(
        payer_acct.key,
        chain_id=688689,
        sender=acct.address,
        nonce=1,
        max_priority_fee_per_gas=1_000_000_000,
        max_fee_per_gas=2_000_000_000,
        gas_limit=50000,
    )
    assert verify_eoa_payer_authorization(
        auth_hex,
        expected_payer=payer_acct.address,
        chain_id=688689,
        sender=acct.address,
        nonce=1,
        max_priority_fee_per_gas=1_000_000_000,
        max_fee_per_gas=2_000_000_000,
        gas_limit=50000,
    )

    # High-s malleable signature MUST be rejected
    bad_s = (SECP256K1_HALF_N + 1).to_bytes(32, "big")
    bad_auth = bytes.fromhex(auth_hex[2:66]) + bad_s + bytes([0])
    assert not verify_eoa_payer_authorization(
        bad_auth,
        expected_payer=payer_acct.address,
        chain_id=688689,
        sender=acct.address,
        nonce=1,
        max_priority_fee_per_gas=1_000_000_000,
        max_fee_per_gas=2_000_000_000,
        gas_limit=50000,
    )


def test_redact_rpc_url() -> None:
    assert (
        redact_rpc_url("https://pharos.g.alchemy.com/v2/abcdef1234567890abcdef")
        == "https://pharos.g.alchemy.com/v2/REDACTED"
    )
    assert redact_rpc_url("https://user:secret@rpc.example.com/?apiKey=123") == "https://rpc.example.com/?REDACTED"


def test_preflight_blocks_unactivated_sender() -> None:
    rpc = MockRpc({"eth_getTransactionCount": "0x0", "eth_getBalance": "0x0"})
    res = SponsorShieldPreflight(rpc).evaluate(  # type: ignore[arg-type]
        sender="0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9",
        payer=PHAROS_ATLANTIC["contracts"]["challenge_sponsor"],
        to=PHAROS_ATLANTIC["contracts"]["reference_app"],
    )
    assert not res.approved
    assert res.code == "SENDER_UNACTIVATED"
    assert res.saved_quota_burn


def test_preflight_approves_healthy_tx() -> None:
    sel_locked = keccak(text="lockedBalanceOf(address)")[:4].hex()
    sel_max_gas = keccak(text="maxGasPriceOf(address)")[:4].hex()
    sel_withdraw = keccak(text="withdrawalOf(address)")[:4].hex()
    sel_delay = keccak(text="getWithdrawDelayBlocks()")[:4].hex()
    sel_cap = keccak(text="maxGasLimitPerTx()")[:4].hex()

    def handle_call(params: list[Any]) -> str:
        data = params[0]["data"][2:]
        if data.startswith(sel_locked):
            return "0x" + abi_encode(["uint256"], [500 * 10**18]).hex()
        if data.startswith(sel_max_gas):
            return "0x" + abi_encode(["uint256"], [20 * 10**9]).hex()
        if data.startswith(sel_withdraw):
            return "0x" + abi_encode(["uint256", "uint256"], [0, 0]).hex()
        if data.startswith(sel_delay):
            return "0x" + abi_encode(["uint256"], [256]).hex()
        if data.startswith(sel_cap):
            return "0x" + abi_encode(["uint64"], [300_000]).hex()
        # checkPayment -> Approved (0)
        return "0x" + abi_encode(["uint8", "uint256", "uint256"], [0, 200_000_000_000_000, 9_500_000_000_000_000]).hex()

    rpc = MockRpc(
        {
            "eth_getTransactionCount": "0x2",
            "eth_getBalance": hex(10**16),
            "eth_getCode": "0x60806040",
            "eth_getBlockByNumber": {"baseFeePerGas": hex(10**9)},
            "eth_estimateGas": hex(44_564),
            "eth_call": handle_call,
        }
    )
    res = SponsorShieldPreflight(rpc).evaluate(  # type: ignore[arg-type]
        sender="0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9",
        payer=PHAROS_ATLANTIC["contracts"]["challenge_sponsor"],
        to=PHAROS_ATLANTIC["contracts"]["reference_app"],
        data="0xa444f5e90000000000000000000000000000000000000000000000000000000000000001",
    )
    assert res.approved
    assert res.gas_plan is not None
    assert res.gas_plan.gas_limit == 49_912
    assert res.gas_plan.max_fee_per_gas == 2 * 10**9


def test_forensics_distinguishes_decline_vs_app_revert() -> None:
    topic = "0x" + keccak(text=QUOTA_RESERVED_SIG).hex()
    tx_base = {
        "type": "0x53",
        "from": "0x25fB52EE1942a3EfEF1732C8125ef953bc475B46",
        "payer": PHAROS_ATLANTIC["contracts"]["challenge_sponsor"],
        "gas": hex(120_000),
        "maxFeePerGas": hex(2 * 10**9),
    }

    # Case 1: Approved App-Revert (QuotaReserved present, sender delta = 0)
    rpc_rev = MockRpc(
        {
            "eth_getTransactionByHash": tx_base,
            "eth_getTransactionReceipt": {
                "blockNumber": hex(100),
                "status": "0x0",
                "gasUsed": hex(34_233),
                "effectiveGasPrice": hex(2 * 10**9),
                "logs": [{"topics": [topic]}],
            },
            "eth_getBalance": hex(10**18),
        }
    )
    rep_rev = ReceiptForensics(rpc_rev).diagnose("0x" + "11" * 32)  # type: ignore[arg-type]
    assert rep_rev.classification == "APPROVED_TARGET_REVERTED"
    assert rep_rev.recommended_compensation_wei == 120_000 * 2 * 10**9

    # Case 2: Sponsor Policy Declined (no QuotaReserved, sender balance decreased)
    def bal_decline(params: list[Any]) -> str:
        return hex(10**18) if params[1] == hex(99) else hex(10**18 - 57_224_000_000_000)

    rpc_dec = MockRpc(
        {
            "eth_getTransactionByHash": tx_base,
            "eth_getTransactionReceipt": {
                "blockNumber": hex(100),
                "status": "0x0",
                "gasUsed": hex(28_612),
                "effectiveGasPrice": hex(2 * 10**9),
                "logs": [],
            },
            "eth_getBalance": bal_decline,
        }
    )
    rep_dec = ReceiptForensics(rpc_dec).diagnose("0x" + "22" * 32)  # type: ignore[arg-type]
    assert rep_dec.classification == "SPONSOR_POLICY_DECLINED"
    assert rep_dec.recommended_compensation_wei == 0


def test_payments_helpers() -> None:
    quote = quote_stablecoin_gas(gas_limit=50_000, max_fee_per_gas_wei=2 * 10**9, pros_price_usd=0.50, markup_bps=1000)
    assert quote.usdc_micro_units == 55
    calldata = encode_erc20_transfer("0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9", 1_000_000)
    assert calldata.startswith("0xa9059cbb")


def test_python_circuit_breaker_and_router_failover() -> None:
    cb = GaslessCircuitBreaker(window_size=4, max_revert_rate=0.4, cooldown_seconds=0.05, min_samples=3)
    assert cb.can_attempt()
    cb.record(False)
    cb.record(False)
    cb.record(True)
    assert cb.state == "OPEN"
    assert not cb.can_attempt()

    # Router fails over from primary (below water level) to backup (healthy)
    primary = PHAROS_ATLANTIC["contracts"]["challenge_sponsor"]
    backup = PHAROS_ATLANTIC["contracts"]["faucet_sponsor"]
    sel_locked = keccak(text="lockedBalanceOf(address)")[:4].hex()
    sel_max_gas = keccak(text="maxGasPriceOf(address)")[:4].hex()
    sel_withdraw = keccak(text="withdrawalOf(address)")[:4].hex()
    sel_delay = keccak(text="getWithdrawDelayBlocks()")[:4].hex()
    sel_cap = keccak(text="maxGasLimitPerTx()")[:4].hex()

    def handle_call(params: list[Any]) -> str:
        data = params[0]["data"][2:]
        if data.startswith(sel_locked):
            target_sponsor = "0x" + data[-40:]
            bal = 10 * 10**18 if target_sponsor.lower() == primary.lower() else 900 * 10**18
            return "0x" + abi_encode(["uint256"], [bal]).hex()
        if data.startswith(sel_max_gas):
            return "0x" + abi_encode(["uint256"], [20 * 10**9]).hex()
        if data.startswith(sel_withdraw):
            return "0x" + abi_encode(["uint256", "uint256"], [0, 0]).hex()
        if data.startswith(sel_delay):
            return "0x" + abi_encode(["uint256"], [256]).hex()
        if data.startswith(sel_cap):
            return "0x" + abi_encode(["uint64"], [300_000]).hex()
        return "0x" + abi_encode(["uint8", "uint256", "uint256"], [0, 100, 1000]).hex()

    rpc = MockRpc(
        {
            "eth_getTransactionCount": "0x2",
            "eth_getBalance": hex(10**16),
            "eth_getCode": "0x60806040",
            "eth_getBlockByNumber": {"baseFeePerGas": hex(10**9)},
            "eth_estimateGas": hex(44_564),
            "eth_call": handle_call,
        }
    )
    router = MultiSponsorRouter(SponsorShieldPreflight(rpc))  # type: ignore[arg-type]
    res = router.route(
        sender="0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9",
        to=PHAROS_ATLANTIC["contracts"]["reference_app"],
        candidates=[
            SponsorRouteCandidate("ChallengeSponsor", primary, 1),
            SponsorRouteCandidate("FaucetSponsor", backup, 2),
        ],
    )
    assert res.routed
    assert res.failed_over
    assert res.selected is not None
    assert res.selected.label == "FaucetSponsor"

