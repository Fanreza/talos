// Example 03: Autonomous AI Agent settling an x402 HTTP 402 payment with 0 PROS
import 'dotenv/config';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  PharosRpcClient,
  SponsorShieldPreflight,
  AgentSpendPolicy,
  prepareX402GaslessPayment,
  quoteStablecoinGas,
} from '../src/index.js';

const wallet = new ethers.Wallet(process.env.PRIVATE_KEY_A!);
const rpc = new PharosRpcClient(PHAROS_ATLANTIC.defaultRpcUrl);

const policy = new AgentSpendPolicy({
  maxTxPerSession: 10,
  maxReserveWeiPerSession: ethers.parseEther('0.01'),
  allowedTargets: ['0x0000000000000000000000000000000000001234'],
});

const preflight = new SponsorShieldPreflight(rpc, {
  policyHook: policy.asPolicyHook(),
});

const payment = await prepareX402GaslessPayment({
  wallet,
  preflight,
  payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
  challenge: {
    scheme: 'exact',
    network: 'pharos-atlantic',
    tokenAddress: '0x0000000000000000000000000000000000001234',
    recipient: '0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9',
    amountAtomic: 1_000_000n,
  },
});

const quote = quoteStablecoinGas({
  gasLimit: payment.decision.gasPlan?.gasLimit ?? 50_000n,
  maxFeePerGasWei: payment.decision.gasPlan?.maxFeePerGas ?? ethers.parseUnits('2', 'gwei'),
});

console.log({ approved: payment.approved, reason: payment.reason, quote });
