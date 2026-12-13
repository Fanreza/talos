// Web Standard Fetch API Handler (Next.js App Router, Hono, Cloudflare Workers, Bun, Deno)

import { SponsorShieldPreflight } from '../core/preflight.js';
import { MultiSponsorRouter } from '../core/router.js';
import { GaslessCircuitBreaker } from '../core/circuitBreaker.js';
import type { PreflightRequest, SponsorCandidate } from '../core/types.js';

export interface FetchGuardOptions {
  preflight: SponsorShieldPreflight;
  candidates?: SponsorCandidate[];
  circuitBreaker?: GaslessCircuitBreaker;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(
    JSON.stringify(payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
    {
      status,
      headers: { 'content-type': 'application/json' },
    }
  );
}

/**
 * Web Standard Request -> Response handler for Next.js App Router, Hono, Cloudflare Workers, Bun, and Deno.
 * Returns HTTP 200 with preflight/route approval, HTTP 422 on blocked tx, or HTTP 503 when circuit breaker is OPEN.
 */
export function createFetchSponsorGuardHandler(options: FetchGuardOptions) {
  const router = options.candidates ? new MultiSponsorRouter(options.preflight) : null;

  return async function handleSponsorGuardRequest(req: Request): Promise<Response> {
    if (options.circuitBreaker) {
      const gate = options.circuitBreaker.canExecute();
      if (!gate.allowed) {
        return jsonResponse(
          { error: 'CIRCUIT_BREAKER_OPEN', state: gate.state, reason: gate.reason },
          503
        );
      }
    }

    type FetchGuardBody = Omit<Partial<PreflightRequest>, 'value' | 'gasLimitOverride'> & {
      value?: string | number | bigint;
      gasLimitOverride?: string | number | bigint;
    };
    let body: FetchGuardBody | null = null;
    try {
      body = (await req.json()) as FetchGuardBody | null;
    } catch {
      return jsonResponse({ error: 'INVALID_JSON', message: 'Request body must be valid JSON.' }, 400);
    }

    if (!body || !body.sender || !body.to) {
      return jsonResponse(
        { error: 'INVALID_SPONSORED_REQUEST', message: 'Body must include sender and to addresses.' },
        400
      );
    }

    const value = body.value !== undefined ? BigInt(body.value) : 0n;
    const gasLimitOverride =
      body.gasLimitOverride !== undefined ? BigInt(body.gasLimitOverride) : undefined;

    if (router && options.candidates && options.candidates.length > 0 && !body.payer) {
      const route = await router.route(
        {
          sender: body.sender,
          to: body.to,
          data: body.data ?? '0x',
          value,
          payerData: body.payerData ?? '0x',
          gasLimitOverride,
          policyId: body.policyId,
        },
        options.candidates
      );
      if (!route.routed || !route.selected) {
        return jsonResponse(
          { error: 'SPONSOR_ROUTE_REJECTED', savedQuotaBurn: true, reason: route.reason, attempts: route.attempts },
          422
        );
      }
      return jsonResponse({ approved: true, route, decision: route.selected.decision }, 200);
    }

    if (!body.payer) {
      return jsonResponse(
        { error: 'MISSING_PAYER', message: 'Provide payer in body or configure candidates.' },
        400
      );
    }

    const decision = await options.preflight.evaluate({
      sender: body.sender,
      payer: body.payer,
      to: body.to,
      data: body.data ?? '0x',
      value,
      payerData: body.payerData ?? '0x',
      gasLimitOverride,
      policyId: body.policyId,
    });

    if (!decision.approved) {
      return jsonResponse(
        {
          error: decision.code,
          stage: decision.stage,
          savedQuotaBurn: decision.savedQuotaBurn,
          reason: decision.reason,
          stages: decision.stages,
        },
        422
      );
    }

    return jsonResponse({ approved: true, decision }, 200);
  };
}
