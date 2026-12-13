// Framework-Agnostic HTTP / Express Relayer Middleware for Pharos 0x53 Sponsorship

import { SponsorShieldPreflight } from '../core/preflight.js';
import { MultiSponsorRouter } from '../core/router.js';
import { GaslessCircuitBreaker } from '../core/circuitBreaker.js';
import type { PreflightDecision, PreflightRequest, RouteResult, SponsorCandidate } from '../core/types.js';

export interface MinimalHttpRequest {
  body?: Partial<PreflightRequest> & { value?: string | number | bigint; gasLimitOverride?: string | number | bigint };
  shieldPreflight?: PreflightDecision;
  shieldRoute?: RouteResult;
}

export interface MinimalHttpResponse {
  status(code: number): MinimalHttpResponse;
  json(payload: unknown): void;
}

export type NextFunction = (err?: unknown) => void;

export interface RelayerMiddlewareOptions {
  preflight: SponsorShieldPreflight;
  candidates?: SponsorCandidate[];
  circuitBreaker?: GaslessCircuitBreaker;
}

function serializeBigInts(obj: unknown): unknown {
  return JSON.parse(
    JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
  );
}

export function createSponsorGuardMiddleware(options: RelayerMiddlewareOptions) {
  const router = options.candidates ? new MultiSponsorRouter(options.preflight) : null;

  return async function sponsorGuardMiddleware(
    req: MinimalHttpRequest,
    res: MinimalHttpResponse,
    next: NextFunction
  ): Promise<void> {
    try {
      if (options.circuitBreaker) {
        const gate = options.circuitBreaker.canExecute();
        if (!gate.allowed) {
          res.status(503).json({
            error: 'CIRCUIT_BREAKER_OPEN',
            state: gate.state,
            reason: gate.reason,
          });
          return;
        }
      }

      const body = req.body;
      if (!body || !body.sender || !body.to) {
        res.status(400).json({
          error: 'INVALID_SPONSORED_REQUEST',
          message: 'Request body must include sender and to addresses.',
        });
        return;
      }

      const value = body.value !== undefined ? BigInt(body.value) : 0n;
      const gasLimitOverride =
        body.gasLimitOverride !== undefined ? BigInt(body.gasLimitOverride) : undefined;

      if (router && options.candidates && options.candidates.length > 0 && !body.payer) {
        const routeResult = await router.route(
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
        req.shieldRoute = routeResult;
        if (!routeResult.routed || !routeResult.selected) {
          res.status(422).json({
            error: 'SPONSOR_ROUTE_REJECTED',
            savedQuotaBurn: true,
            reason: routeResult.reason,
            attempts: serializeBigInts(routeResult.attempts),
          });
          return;
        }
        req.shieldPreflight = routeResult.selected.decision;
        next();
        return;
      }

      if (!body.payer) {
        res.status(400).json({
          error: 'MISSING_PAYER',
          message: 'Provide payer address in body or configure candidates in middleware.',
        });
        return;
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

      req.shieldPreflight = decision;

      if (!decision.approved) {
        res.status(422).json({
          error: decision.code,
          stage: decision.stage,
          savedQuotaBurn: decision.savedQuotaBurn,
          reason: decision.reason,
          remediation: decision.remediation ?? null,
          stages: decision.stages,
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
