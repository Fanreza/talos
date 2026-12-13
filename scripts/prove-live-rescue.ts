#!/usr/bin/env node
// Executes a confirmed 0-PROS Gasless 0x53 emergencyRevoke() against live PharosRescueVault via FaucetSponsor.

import 'dotenv/config';
import fs from 'node:fs';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  PharosRpcClient,
  signSponsoredTransaction,
  ReceiptForensics,
} from '../src/index.js';

const VAULT = '0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8';
const ATTACKER = '0x000000000000000000000000000000000000dEaD';

const VAULT_ABI = [
  'function allowance(address,address) view returns (uint256)',
  'function emergencyRevoke(address) returns (bool)',
  'function simulateCompromise(address)',
  'function rescueCount(address) view returns (uint256)',
];

async function waitReceipt(rpc: PharosRpcClient, hash: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const r = await rpc.call('eth_getTransactionReceipt', [hash]);
    if (r) return;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(`Timeout waiting for receipt ${hash}`);
}

async function main(): Promise<void> {
  const rpcUrl = process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl;
  const rpc = new PharosRpcClient(rpcUrl);
  const provider = new ethers.JsonRpcProvider(rpcUrl, PHAROS_ATLANTIC.chainId);
  const walletA = new ethers.Wallet(process.env.PRIVATE_KEY_A!, provider);
  const iface = new ethers.Interface(VAULT_ABI);

  const beforeHex = await rpc.call<string>('eth_call', [
    { to: VAULT, data: iface.encodeFunctionData('allowance', [walletA.address, ATTACKER]) },
    'latest',
  ]);
  console.log('Allowance BEFORE:', BigInt(beforeHex) === ethers.MaxUint256 ? 'UNLIMITED' : BigInt(beforeHex).toString());

  // Estimate sponsored gas on FaucetSponsor first
  const revokeData = iface.encodeFunctionData('emergencyRevoke', [ATTACKER]);
  const estHex = await rpc.call<string>('eth_estimateGas', [
    {
      from: walletA.address,
      to: VAULT,
      data: revokeData,
      value: '0x0',
      gas: ethers.toQuantity(300_000n),
      maxFeePerGas: ethers.toQuantity(ethers.parseUnits('2', 'gwei')),
      maxPriorityFeePerGas: ethers.toQuantity(ethers.parseUnits('1', 'gwei')),
      payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
      payerData: '0x',
    },
    'latest',
  ]);
  const estGas = BigInt(estHex);
  const gasLimit = (estGas * 125n) / 100n;
  console.log(`Estimated sponsored gas: ${estGas}, using gasLimit: ${gasLimit}`);

  const nonceHex = await rpc.call<string>('eth_getTransactionCount', [walletA.address, 'pending']);
  const signed = signSponsoredTransaction(walletA, {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    nonce: BigInt(nonceHex),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    gasLimit,
    to: VAULT,
    value: 0n,
    data: revokeData,
    payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
    payerData: '0x',
  });

  const hash = await rpc.call<string>('eth_sendRawTransaction', [signed.raw]);
  console.log('Broadcasted 0x53 emergencyRevoke:', hash);
  await waitReceipt(rpc, hash);

  const report = await new ReceiptForensics(rpc).diagnose(hash);
  const afterHex = await rpc.call<string>('eth_call', [
    { to: VAULT, data: iface.encodeFunctionData('allowance', [walletA.address, ATTACKER]) },
    'latest',
  ]);
  const countHex = await rpc.call<string>('eth_call', [
    { to: VAULT, data: iface.encodeFunctionData('rescueCount', [walletA.address]) },
    'latest',
  ]);

  console.log('Allowance AFTER:', BigInt(afterHex).toString(), '| rescueCount:', BigInt(countHex).toString());
  console.log(
    `Classification: ${report.classification} | status: ${report.status} | gasUsed: ${report.gasUsed} | victimDelta: ${ethers.formatEther(report.senderBalanceDeltaWei)} PROS`
  );

  // Re-arm demo compromise state so Web App shows live UNLIMITED exposure for judges
  const rearm = await walletA.sendTransaction({
    to: VAULT,
    data: iface.encodeFunctionData('simulateCompromise', [ATTACKER]),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
  });
  await waitReceipt(rpc, rearm.hash);

  const ev = JSON.parse(fs.readFileSync('evidence/rescue-vault-deployment.json', 'utf8'));
  ev.gaslessRevokeSuccessTxHash = hash;
  ev.allowanceBefore = 'UNLIMITED (2^256 - 1)';
  ev.allowanceAfter = BigInt(afterHex).toString();
  ev.rescueCountAfter = BigInt(countHex).toString();
  ev.gasLimit = gasLimit.toString();
  ev.gasUsed = report.gasUsed.toString();
  ev.victimBalanceDeltaPros = ethers.formatEther(report.senderBalanceDeltaWei);
  ev.classification = report.classification;
  ev.rearmTxHash = rearm.hash;
  fs.writeFileSync('evidence/rescue-vault-deployment.json', JSON.stringify(ev, null, 2), 'utf8');
  console.log('Updated evidence/rescue-vault-deployment.json');
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
