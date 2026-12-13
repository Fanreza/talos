// Example 04: Nonce-managed sequential signing + MultiRpcClient failover
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  MultiRpcClient,
  SponsoredNonceManager,
  signSponsoredTransaction,
} from '../src/index.js';

const rpc = new MultiRpcClient([
  process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl,
  PHAROS_ATLANTIC.defaultRpcUrl,
]);

const nonces = new SponsoredNonceManager(rpc);
const wallet = ethers.Wallet.createRandom();

// Acquire 3 collision-free sequential nonces concurrently
const [n0, n1, n2] = await Promise.all([
  nonces.acquire(wallet.address),
  nonces.acquire(wallet.address),
  nonces.acquire(wallet.address),
]);

const signedBatch = [n0, n1, n2].map((nonce) =>
  signSponsoredTransaction(wallet, {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    nonce,
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    gasLimit: 50_000n,
    to: PHAROS_ATLANTIC.contracts.referenceApp,
    data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
    payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
  })
);

console.log('Signed collision-free batch:', signedBatch.map((s) => s.hash));
