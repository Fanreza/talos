"""Spec-compliant Pharos EIP-2718 type-0x53 RLP codec, signer, decoder, and EOA payer auth."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import rlp
from eth_account import Account
from eth_keys import keys
from eth_utils import keccak, to_bytes, to_checksum_address

from .constants import PAYER_AUTH_MAGIC, SECP256K1_HALF_N, TX_TYPE_SPONSORED, UINT64_MAX


def _int_to_rlp_bytes(value: int) -> bytes:
    if value < 0:
        raise ValueError(f"RLP integer cannot be negative: {value}")
    if value == 0:
        return b""
    length = (value.bit_length() + 7) // 8
    return value.to_bytes(length, "big")


def _rlp_bytes_to_int(raw: bytes) -> int:
    if len(raw) == 0:
        return 0
    if raw[0] == 0:
        raise ValueError("Non-canonical RLP integer: leading zero byte")
    return int.from_bytes(raw, "big")


def _hex_to_bytes(value: str | bytes) -> bytes:
    if isinstance(value, (bytes, bytearray)):
        return bytes(value)
    cleaned = value[2:] if value.startswith(("0x", "0X")) else value
    if len(cleaned) == 0:
        return b""
    if len(cleaned) % 2 == 1:
        cleaned = "0" + cleaned
    return bytes.fromhex(cleaned)


def _addr_to_bytes(addr: str | None) -> bytes:
    if addr is None or addr == "":
        return b""
    checksum = to_checksum_address(addr)
    return bytes.fromhex(checksum[2:])


def _validate_unsigned(tx: SponsoredTransactionInput) -> None:
    if tx.chain_id <= 0:
        raise ValueError("chain_id must be positive")
    if tx.nonce < 0 or tx.nonce > UINT64_MAX:
        raise ValueError(f"nonce out of uint64 bounds: {tx.nonce}")
    if tx.gas_limit <= 0 or tx.gas_limit > UINT64_MAX:
        raise ValueError(f"gas_limit out of uint64 bounds: {tx.gas_limit}")
    if tx.max_priority_fee_per_gas < 0 or tx.max_fee_per_gas < 0:
        raise ValueError("gas fees cannot be negative")
    if tx.max_fee_per_gas < tx.max_priority_fee_per_gas:
        raise ValueError(
            f"max_fee_per_gas ({tx.max_fee_per_gas}) must be >= max_priority_fee_per_gas ({tx.max_priority_fee_per_gas})"
        )
    if tx.value < 0:
        raise ValueError("value cannot be negative")


@dataclass(frozen=True)
class SponsoredTransactionInput:
    chain_id: int
    nonce: int
    max_priority_fee_per_gas: int
    max_fee_per_gas: int
    gas_limit: int
    to: str | None
    value: int
    data: str | bytes
    payer: str
    payer_data: str | bytes = b""
    access_list: tuple[tuple[str, tuple[str, ...]], ...] = ()


@dataclass(frozen=True)
class SignedSponsoredTransaction:
    raw: str
    hash: str
    signing_hash: str
    sender: str
    payer: str
    y_parity: int
    r: str
    s: str


@dataclass(frozen=True)
class DecodedSponsoredTransaction:
    tx_type: int
    hash: str
    signing_hash: str
    sender: str
    chain_id: int
    nonce: int
    max_priority_fee_per_gas: int
    max_fee_per_gas: int
    gas_limit: int
    to: str | None
    value: int
    data: str
    access_list: list[tuple[str, list[str]]]
    payer: str
    payer_data: str
    y_parity: int
    r: str
    s: str


def _encode_access_list(
    access_list: tuple[tuple[str, tuple[str, ...]], ...],
) -> list[list[Any]]:
    encoded: list[list[Any]] = []
    for addr, slots in access_list:
        encoded.append([_addr_to_bytes(addr), [_hex_to_bytes(s) for s in slots]])
    return encoded


def compute_sponsored_signing_hash(tx: SponsoredTransactionInput) -> bytes:
    """Compute keccak256(0x53 || rlp([11 unsigned fields]))."""
    _validate_unsigned(tx)
    unsigned_fields = [
        _int_to_rlp_bytes(tx.chain_id),
        _int_to_rlp_bytes(tx.nonce),
        _int_to_rlp_bytes(tx.max_priority_fee_per_gas),
        _int_to_rlp_bytes(tx.max_fee_per_gas),
        _int_to_rlp_bytes(tx.gas_limit),
        _addr_to_bytes(tx.to),
        _int_to_rlp_bytes(tx.value),
        _hex_to_bytes(tx.data),
        _encode_access_list(tx.access_list),
        _addr_to_bytes(tx.payer),
        _hex_to_bytes(tx.payer_data),
    ]
    payload = bytes([TX_TYPE_SPONSORED]) + rlp.encode(unsigned_fields)
    return keccak(payload)


def sign_sponsored_transaction(
    tx: SponsoredTransactionInput,
    private_key: str | bytes,
) -> SignedSponsoredTransaction:
    """Sign a Pharos type-0x53 transaction and return the 14-field EIP-2718 raw hex."""
    _validate_unsigned(tx)
    acct = Account.from_key(private_key)
    priv = keys.PrivateKey(to_bytes(hexstr=acct.key.hex()))
    sig_hash = compute_sponsored_signing_hash(tx)
    sig = priv.sign_msg_hash(sig_hash)

    if sig.s > SECP256K1_HALF_N:
        raise ValueError("Signature s is not canonical EIP-2 low-s")

    fields = [
        _int_to_rlp_bytes(tx.chain_id),
        _int_to_rlp_bytes(tx.nonce),
        _int_to_rlp_bytes(tx.max_priority_fee_per_gas),
        _int_to_rlp_bytes(tx.max_fee_per_gas),
        _int_to_rlp_bytes(tx.gas_limit),
        _addr_to_bytes(tx.to),
        _int_to_rlp_bytes(tx.value),
        _hex_to_bytes(tx.data),
        _encode_access_list(tx.access_list),
        _addr_to_bytes(tx.payer),
        _hex_to_bytes(tx.payer_data),
        _int_to_rlp_bytes(sig.v),
        _int_to_rlp_bytes(sig.r),
        _int_to_rlp_bytes(sig.s),
    ]
    raw_bytes = bytes([TX_TYPE_SPONSORED]) + rlp.encode(fields)
    tx_hash = keccak(raw_bytes)
    return SignedSponsoredTransaction(
        raw="0x" + raw_bytes.hex(),
        hash="0x" + tx_hash.hex(),
        signing_hash="0x" + sig_hash.hex(),
        sender=to_checksum_address(acct.address),
        payer=to_checksum_address(tx.payer),
        y_parity=sig.v,
        r="0x" + sig.r.to_bytes(32, "big").hex(),
        s="0x" + sig.s.to_bytes(32, "big").hex(),
    )


def decode_sponsored_transaction(raw_hex: str) -> DecodedSponsoredTransaction:
    """Decode and verify a 14-field Pharos type-0x53 EIP-2718 transaction."""
    raw_bytes = _hex_to_bytes(raw_hex)
    if len(raw_bytes) < 2 or raw_bytes[0] != TX_TYPE_SPONSORED:
        raise ValueError(f"Expected EIP-2718 type 0x53 prefix, got 0x{raw_bytes[:1].hex()}")

    fields = rlp.decode(raw_bytes[1:])
    if not isinstance(fields, list) or len(fields) != 14:
        raise ValueError(f"Expected 14 RLP fields for type-0x53 tx, got {len(fields) if isinstance(fields, list) else 'non-list'}")

    chain_id = _rlp_bytes_to_int(fields[0])
    nonce = _rlp_bytes_to_int(fields[1])
    max_priority_fee = _rlp_bytes_to_int(fields[2])
    max_fee = _rlp_bytes_to_int(fields[3])
    gas_limit = _rlp_bytes_to_int(fields[4])
    to_bytes_val: bytes = fields[5]
    to_addr = to_checksum_address("0x" + to_bytes_val.hex()) if len(to_bytes_val) == 20 else None
    if len(to_bytes_val) not in (0, 20):
        raise ValueError(f"Invalid 'to' length: {len(to_bytes_val)}")
    value = _rlp_bytes_to_int(fields[6])
    data_bytes: bytes = fields[7]

    access_list: list[tuple[str, list[str]]] = []
    for item in fields[8]:
        addr = to_checksum_address("0x" + item[0].hex())
        slots = ["0x" + slot.hex() for slot in item[1]]
        access_list.append((addr, slots))

    payer_bytes: bytes = fields[9]
    if len(payer_bytes) != 20:
        raise ValueError(f"Invalid payer length: {len(payer_bytes)}")
    payer = to_checksum_address("0x" + payer_bytes.hex())
    payer_data: bytes = fields[10]

    y_parity = _rlp_bytes_to_int(fields[11])
    if y_parity not in (0, 1):
        raise ValueError(f"Invalid y_parity: {y_parity}")
    r_int = _rlp_bytes_to_int(fields[12])
    s_int = _rlp_bytes_to_int(fields[13])
    if s_int == 0 or s_int > SECP256K1_HALF_N:
        raise ValueError("Signature s violates EIP-2 canonical low-s bound")

    unsigned_payload = bytes([TX_TYPE_SPONSORED]) + rlp.encode(fields[:11])
    sig_hash = keccak(unsigned_payload)
    sig = keys.Signature(vrs=(y_parity, r_int, s_int))
    sender = to_checksum_address(sig.recover_public_key_from_msg_hash(sig_hash).to_checksum_address())
    tx_hash = keccak(raw_bytes)

    return DecodedSponsoredTransaction(
        tx_type=TX_TYPE_SPONSORED,
        hash="0x" + tx_hash.hex(),
        signing_hash="0x" + sig_hash.hex(),
        sender=sender,
        chain_id=chain_id,
        nonce=nonce,
        max_priority_fee_per_gas=max_priority_fee,
        max_fee_per_gas=max_fee,
        gas_limit=gas_limit,
        to=to_addr,
        value=value,
        data="0x" + data_bytes.hex(),
        access_list=access_list,
        payer=payer,
        payer_data="0x" + payer_data.hex(),
        y_parity=y_parity,
        r="0x" + r_int.to_bytes(32, "big").hex(),
        s="0x" + s_int.to_bytes(32, "big").hex(),
    )


def compute_eoa_payer_auth_digest(
    *,
    chain_id: int,
    sender: str,
    nonce: int,
    max_priority_fee_per_gas: int,
    max_fee_per_gas: int,
    gas_limit: int,
) -> bytes:
    """Compute keccak256(0x53 || 0x00 || rlp([chainId, sender, nonce, maxPriorityFee, maxFee, gasLimit]))."""
    fields = [
        _int_to_rlp_bytes(chain_id),
        _addr_to_bytes(sender),
        _int_to_rlp_bytes(nonce),
        _int_to_rlp_bytes(max_priority_fee_per_gas),
        _int_to_rlp_bytes(max_fee_per_gas),
        _int_to_rlp_bytes(gas_limit),
    ]
    return keccak(bytes([TX_TYPE_SPONSORED, PAYER_AUTH_MAGIC]) + rlp.encode(fields))


def sign_eoa_payer_authorization(
    payer_private_key: str | bytes,
    *,
    chain_id: int,
    sender: str,
    nonce: int,
    max_priority_fee_per_gas: int,
    max_fee_per_gas: int,
    gas_limit: int,
) -> str:
    """Sign a 65-byte EOA payer authorization (r || s || yParity) for payerData."""
    acct = Account.from_key(payer_private_key)
    priv = keys.PrivateKey(to_bytes(hexstr=acct.key.hex()))
    digest = compute_eoa_payer_auth_digest(
        chain_id=chain_id,
        sender=sender,
        nonce=nonce,
        max_priority_fee_per_gas=max_priority_fee_per_gas,
        max_fee_per_gas=max_fee_per_gas,
        gas_limit=gas_limit,
    )
    sig = priv.sign_msg_hash(digest)
    if sig.s > SECP256K1_HALF_N:
        raise ValueError("EOA payer signature s violates EIP-2 low-s")
    raw = sig.r.to_bytes(32, "big") + sig.s.to_bytes(32, "big") + bytes([sig.v])
    return "0x" + raw.hex()


def verify_eoa_payer_authorization(
    payer_data_hex: str | bytes,
    *,
    expected_payer: str,
    chain_id: int,
    sender: str,
    nonce: int,
    max_priority_fee_per_gas: int,
    max_fee_per_gas: int,
    gas_limit: int,
) -> bool:
    """Verify a 65-byte EOA payer authorization with strict EIP-2 low-s enforcement."""
    raw = _hex_to_bytes(payer_data_hex)
    if len(raw) != 65:
        return False
    r_int = int.from_bytes(raw[:32], "big")
    s_int = int.from_bytes(raw[32:64], "big")
    v = raw[64]
    if v not in (0, 1) or s_int == 0 or s_int > SECP256K1_HALF_N:
        return False
    digest = compute_eoa_payer_auth_digest(
        chain_id=chain_id,
        sender=sender,
        nonce=nonce,
        max_priority_fee_per_gas=max_priority_fee_per_gas,
        max_fee_per_gas=max_fee_per_gas,
        gas_limit=gas_limit,
    )
    try:
        sig = keys.Signature(vrs=(v, r_int, s_int))
        recovered = sig.recover_public_key_from_msg_hash(digest).to_checksum_address()
        return recovered.lower() == to_checksum_address(expected_payer).lower()
    except Exception:
        return False
