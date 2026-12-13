// Example 01: 3-line gasless 0x53 transaction with preflight, 2x baseFee sizing & failover
import 'dotenv/config';
import { ethers } from 'ethers';
import { PHAROS_ATLANTIC, withPharosGasless } from '../src/index.js';

const wallet = new ethers.Wallet(process.env.PRIVATE_KEY_A!);
const client = withPharosGasless(wallet, {
  sponsors: [
    { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
    { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
  ],
  circuitBreaker: { windowSize: 10, maxRevertRate: 0.3, cooldownMs: 60_000 },
});

const res = await client.sendSponsored({
  to: PHAROS_ATLANTIC.contracts.referenceApp,
  data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
  dryRun: true, // set false to broadcast
});

console.log(res.status, res.reason);
