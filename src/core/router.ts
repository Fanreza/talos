// Multi-Sponsor Smart Router & Auto-Failover Engine
// Adapted from ZeroDev UltraRelay multi-provider failover pattern for Pharos 0x53

import { SponsorShieldPreflight } from './preflight.js';
import type {
  PreflightRequest,
  RouteCandidateResult,
  RouteResult,
  SponsorCandidate,
} from './types.js';

export class MultiSponsorRouter {
  private readonly preflight: SponsorShieldPreflight;

  constructor(preflight: SponsorShieldPreflight) {
    this.preflight = preflight;
  }

  async route(
    request: Omit<PreflightRequest, 'payer'>,
    candidates: SponsorCandidate[]
  ): Promise<RouteResult> {
    if (candidates.length === 0) {
      return {
        routed: false,
        failedOver: false,
        attempts: [],
        reason: 'No candidate sponsors provided.',
      };
    }

    const ordered = candidates.map((c, idx) => ({
      label: c.label,
      address: c.address,
      priority: c.priority ?? idx + 1,
    }));

    const attempts: RouteCandidateResult[] = await Promise.all(
      ordered.map(async (c) => ({
        label: c.label,
        address: c.address,
        priority: c.priority,
        decision: await this.preflight.evaluate({ ...request, payer: c.address }),
      }))
    );

    attempts.sort((a, b) => a.priority - b.priority);
    const eligible = attempts.filter((a) => a.decision.approved);

    if (eligible.length === 0) {
      const summary = attempts
        .map((a) => `${a.label}:${a.decision.code}`)
        .join(', ');
      return {
        routed: false,
        failedOver: false,
        attempts,
        reason: `All ${attempts.length} candidate sponsor(s) declined (${summary}).`,
      };
    }

    // Pick lowest priority index first; tie-break by lowest upfront reservation, then highest vault headroom
    eligible.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const resA = a.decision.gasPlan?.upfrontReserveWei ?? 0n;
      const resB = b.decision.gasPlan?.upfrontReserveWei ?? 0n;
      if (resA !== resB) return resA < resB ? -1 : 1;
      const headA = a.decision.registry?.headroomWei ?? 0n;
      const headB = b.decision.registry?.headroomWei ?? 0n;
      return headA > headB ? -1 : headA < headB ? 1 : 0;
    });

    const selected = eligible[0];
    const primary = attempts[0];
    const failedOver = selected.address.toLowerCase() !== primary.address.toLowerCase();

    return {
      routed: true,
      selected,
      failedOver,
      attempts,
      reason: failedOver
        ? `Primary sponsor ${primary.label} failed (${primary.decision.code}); automatically failed over to ${selected.label}.`
        : `Selected primary sponsor ${selected.label}.`,
    };
  }
}
