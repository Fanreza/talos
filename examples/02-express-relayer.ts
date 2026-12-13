// Example 02: Relayer HTTP middleware with Circuit Breaker and Multi-Sponsor Failover
import {
  PHAROS_ATLANTIC,
  PharosRpcClient,
  SponsorShieldPreflight,
  GaslessCircuitBreaker,
  createSponsorGuardMiddleware,
} from '../src/index.js';

const rpc = new PharosRpcClient(PHAROS_ATLANTIC.defaultRpcUrl);
const preflight = new SponsorShieldPreflight(rpc);
const circuitBreaker = new GaslessCircuitBreaker({ windowSize: 10, maxRevertRate: 0.3 });

export const relayMiddleware = createSponsorGuardMiddleware({
  preflight,
  circuitBreaker,
  candidates: [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ],
});

// Mount in Express: app.post('/relay', relayMiddleware, handler)
console.log('Relayer middleware initialized:', typeof relayMiddleware);
