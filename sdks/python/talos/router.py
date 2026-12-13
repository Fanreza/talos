"""Multi-sponsor automatic failover router and rolling revert-rate circuit breaker."""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass

from .preflight import PreflightDecision, SponsorShieldPreflight


@dataclass(frozen=True)
class SponsorRouteCandidate:
    label: str
    address: str
    priority: int = 1


@dataclass(frozen=True)
class RouteAttempt:
    label: str
    address: str
    priority: int
    decision: PreflightDecision


@dataclass(frozen=True)
class RouteResult:
    routed: bool
    failed_over: bool
    selected: RouteAttempt | None
    attempts: list[RouteAttempt]
    reason: str


class MultiSponsorRouter:
    """Evaluates candidate sponsors in priority order and fails over automatically."""

    def __init__(self, preflight: SponsorShieldPreflight) -> None:
        self.preflight = preflight

    def route(
        self,
        *,
        sender: str,
        to: str,
        candidates: list[SponsorRouteCandidate],
        data: str = "0x",
        value: int = 0,
        payer_data: str = "0x",
    ) -> RouteResult:
        ordered = sorted(candidates, key=lambda c: c.priority)
        attempts: list[RouteAttempt] = []
        selected: RouteAttempt | None = None

        for idx, cand in enumerate(ordered):
            dec = self.preflight.evaluate(
                sender=sender,
                payer=cand.address,
                to=to,
                data=data,
                value=value,
                payer_data=payer_data,
            )
            attempt = RouteAttempt(
                label=cand.label,
                address=cand.address,
                priority=cand.priority,
                decision=dec,
            )
            attempts.append(attempt)
            if dec.approved and selected is None:
                selected = attempt
                failed_over = idx > 0
                if failed_over:
                    first = attempts[0]
                    reason = (
                        f"Primary sponsor {first.label} failed ({first.decision.code}); "
                        f"automatically failed over to {cand.label}."
                    )
                else:
                    reason = f"Selected primary sponsor {cand.label}."
                return RouteResult(
                    routed=True,
                    failed_over=failed_over,
                    selected=selected,
                    attempts=attempts,
                    reason=reason,
                )

        return RouteResult(
            routed=False,
            failed_over=False,
            selected=None,
            attempts=attempts,
            reason="All candidate sponsors failed preflight checks.",
        )


class GaslessCircuitBreaker:
    """Rolling-window revert-rate circuit breaker (CLOSED -> OPEN -> HALF_OPEN)."""

    def __init__(
        self,
        *,
        window_size: int = 10,
        max_revert_rate: float = 0.30,
        cooldown_seconds: float = 60.0,
        min_samples: int = 3,
    ) -> None:
        self.window_size = window_size
        self.max_revert_rate = max_revert_rate
        self.cooldown_seconds = cooldown_seconds
        self.min_samples = min_samples
        self._outcomes: deque[bool] = deque(maxlen=window_size)
        self._state: str = "CLOSED"
        self._opened_at: float | None = None

    @property
    def state(self) -> str:
        if self._state == "OPEN" and self._opened_at is not None:
            if (time.monotonic() - self._opened_at) >= self.cooldown_seconds:
                self._state = "HALF_OPEN"
        return self._state

    @property
    def revert_rate(self) -> float:
        if not self._outcomes:
            return 0.0
        failures = sum(1 for ok in self._outcomes if not ok)
        return failures / len(self._outcomes)

    def can_attempt(self) -> bool:
        return self.state != "OPEN"

    def record(self, success: bool) -> str:
        current = self.state
        if current == "HALF_OPEN":
            if success:
                self._outcomes.clear()
                self._outcomes.append(True)
                self._state = "CLOSED"
                self._opened_at = None
            else:
                self._state = "OPEN"
                self._opened_at = time.monotonic()
            return self._state

        self._outcomes.append(success)
        if len(self._outcomes) >= self.min_samples and self.revert_rate > self.max_revert_rate:
            self._state = "OPEN"
            self._opened_at = time.monotonic()
        return self._state
