"""talos-py CLI for Pharos Atlantic type-0x53 diagnostics, preflight, and routing."""

from __future__ import annotations

import argparse
import dataclasses
import json
import sys
from typing import Any

from . import __version__
from .constants import PHAROS_ATLANTIC
from .forensics import ReceiptForensics
from .payments import quote_stablecoin_gas
from .preflight import SponsorShieldPreflight
from .registry import SponsorRegistryReader
from .router import MultiSponsorRouter, SponsorRouteCandidate
from .rpc import PharosRpcClient, redact_rpc_url


def _as_json(obj: Any) -> str:
    def _default(val: Any) -> Any:
        if dataclasses.is_dataclass(val) and not isinstance(val, type):
            return dataclasses.asdict(val)
        return str(val)

    return json.dumps(obj, indent=2, default=_default)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="talos-py", description="talos Python CLI for Pharos type-0x53")
    parser.add_argument("--version", action="version", version=f"talos-py v{__version__}")
    parser.add_argument("--rpc", default=PHAROS_ATLANTIC["default_rpc_url"], help="Pharos JSON-RPC URL")
    sub = parser.add_subparsers(dest="cmd")

    sub.add_parser("doctor", help="Check Pharos Atlantic RPC and default sponsors")

    p_pf = sub.add_parser("preflight", help="Run 6-stage preflight check")
    p_pf.add_argument("--sender", required=True)
    p_pf.add_argument("--sponsor", default=PHAROS_ATLANTIC["contracts"]["challenge_sponsor"])
    p_pf.add_argument("--to", default=PHAROS_ATLANTIC["contracts"]["reference_app"])
    p_pf.add_argument(
        "--data",
        default="0xa444f5e90000000000000000000000000000000000000000000000000000000000000001",
    )

    p_rt = sub.add_parser("route", help="Route across ChallengeSponsor, FaucetSponsor, TargetedSponsor")
    p_rt.add_argument("--sender", required=True)
    p_rt.add_argument("--to", default=PHAROS_ATLANTIC["contracts"]["reference_app"])
    p_rt.add_argument(
        "--data",
        default="0xa444f5e90000000000000000000000000000000000000000000000000000000000000001",
    )

    p_dg = sub.add_parser("diagnose", help="Diagnose a Pharos type-0x53 transaction hash")
    p_dg.add_argument("tx_hash")

    p_qt = sub.add_parser("quote-usdc", help="Quote gas reservation in 6-decimal USDC micro-units")
    p_qt.add_argument("--gas", type=int, default=50_000)
    p_qt.add_argument("--gwei", type=int, default=2)
    p_qt.add_argument("--pros-usd", type=float, default=0.50)
    p_qt.add_argument("--markup-bps", type=int, default=1000)

    args = parser.parse_args(argv)
    if not args.cmd:
        parser.print_help()
        return 0

    rpc = PharosRpcClient(args.rpc)

    if args.cmd == "doctor":
        chain_id = int(rpc.call("eth_chainId", []), 16)
        block_num = int(rpc.call("eth_blockNumber", []), 16)
        reader = SponsorRegistryReader(rpc)
        sponsors = []
        for label, key in [
            ("ChallengeSponsor", "challenge_sponsor"),
            ("FaucetSponsor", "faucet_sponsor"),
            ("TargetedSponsor", "targeted_sponsor"),
        ]:
            snap = reader.read_sponsor(PHAROS_ATLANTIC["contracts"][key])
            sponsors.append(
                {
                    "label": label,
                    "address": snap.sponsor,
                    "locked_pros": round(snap.locked_balance_wei / 1e18, 4),
                    "cap_gwei": snap.max_gas_price_wei / 1e9,
                    "above_water_level": snap.above_water_level,
                    "is_exiting": snap.is_exiting,
                }
            )
        print(
            _as_json(
                {
                    "version": __version__,
                    "rpc_url": redact_rpc_url(args.rpc),
                    "chain_id": chain_id,
                    "block_number": block_num,
                    "sponsors": sponsors,
                }
            )
        )
        return 0

    if args.cmd == "preflight":
        dec = SponsorShieldPreflight(rpc).evaluate(
            sender=args.sender,
            payer=args.sponsor,
            to=args.to,
            data=args.data,
        )
        print(_as_json(dec))
        return 0 if dec.approved else 1

    if args.cmd == "route":
        res = MultiSponsorRouter(SponsorShieldPreflight(rpc)).route(
            sender=args.sender,
            to=args.to,
            data=args.data,
            candidates=[
                SponsorRouteCandidate("ChallengeSponsor", PHAROS_ATLANTIC["contracts"]["challenge_sponsor"], 1),
                SponsorRouteCandidate("FaucetSponsor", PHAROS_ATLANTIC["contracts"]["faucet_sponsor"], 2),
                SponsorRouteCandidate("TargetedSponsor", PHAROS_ATLANTIC["contracts"]["targeted_sponsor"], 3),
            ],
        )
        print(_as_json(res))
        return 0 if res.routed else 1

    if args.cmd == "diagnose":
        rep = ReceiptForensics(rpc).diagnose(args.tx_hash)
        print(_as_json(rep))
        return 0

    if args.cmd == "quote-usdc":
        q = quote_stablecoin_gas(
            gas_limit=args.gas,
            max_fee_per_gas_wei=args.gwei * 1_000_000_000,
            pros_price_usd=args.pros_usd,
            markup_bps=args.markup_bps,
        )
        print(_as_json(q))
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
