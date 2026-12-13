# `talos-pharos` (Python SDK)

Native Python SDK for Pharos EIP-2718 type-`0x53` sponsored transactions, `SponsorRegistry` inspection, 6-stage preflight guard, and 4-way receipt forensics.

Requires Python `>=3.10` and `eth-account>=0.11.0`.

## Installation

```bash
pip install "git+https://github.com/Fanreza/talos.git#subdirectory=sdks/python"
```

Or install locally in editable mode:

```bash
cd sdks/python
pip install -e ".[dev]"
pytest
```

## Quick Start

```python
from talos import (
    PHAROS_ATLANTIC,
    PharosRpcClient,
    SponsorShieldPreflight,
    ReceiptForensics,
    SponsoredTransactionInput,
    sign_sponsored_transaction,
)

rpc = PharosRpcClient()

# 1. Run 6-stage preflight guard before signing
decision = SponsorShieldPreflight(rpc).evaluate(
    sender="0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9",
    payer=PHAROS_ATLANTIC["contracts"]["challenge_sponsor"],
    to=PHAROS_ATLANTIC["contracts"]["reference_app"],
    data="0xa444f5e90000000000000000000000000000000000000000000000000000000000000001",
)
print(decision.approved, decision.code, decision.gas_plan)

# 2. Diagnose any on-chain 0x53 transaction hash
report = ReceiptForensics(rpc).diagnose(
    "0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f"
)
print(report.classification, report.sender_balance_delta_wei)
```

## CLI (`talos-py`)

```bash
talos-py doctor
talos-py preflight --sender 0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9
talos-py route --sender 0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C
talos-py diagnose 0x504cd21b9b9fdcb0e4ec11f96a92a8df7aad9c2fdf10000a11def800d12c842f
talos-py quote-usdc --gas 50000 --gwei 2
```
