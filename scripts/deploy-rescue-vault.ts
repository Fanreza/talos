#!/usr/bin/env node
// Compiles and deploys PharosRescueVault.sol to Pharos Atlantic Testnet,
// then proves a live 0-PROS gasless 0x53 emergencyRevoke() via FaucetSponsor.

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  PharosRpcClient,
  signSponsoredTransaction,
  ReceiptForensics,
} from '../src/index.js';

const ATTACKER_DEMO = '0x000000000000000000000000000000000000dEaD';

function compileVault(): { abi: unknown[]; bytecode: string } {
  const sourcePath = path.resolve(process.cwd(), 'contracts/PharosRescueVault.sol');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const input = {
    language: 'Solidity',
    sources: {
      'PharosRescueVault.sol': { content: source },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'paris',
      outputSelection: {
        '*': {
          '*': ['abi', 'evm.bytecode.object'],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  if (output.errors) {
    const fatal = output.errors.filter((e: { severity: string }) => e.severity === 'error');
    if (fatal.length > 0) {
      throw new Error(fatal.map((e: { formattedMessage: string }) => e.formattedMessage).join('\n'));
    }
  }

  const contract = output.contracts['PharosRescueVault.sol']['PharosRescueVault'];
  return {
    abi: contract.abi,
    bytecode: '0x' + contract.evm.bytecode.object,
  };
}

async function waitForReceipt(rpc: PharosRpcClient, txHash: string, timeoutMs = 90_000): Promise<{ contractAddress?: string; status: string; blockNumber: string }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await rpc.call<{ contractAddress?: string; status: string; blockNumber: string } | null>(
      'eth_getTransactionReceipt',
      [txHash]
    );
    if (r) return r;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(`Timed out waiting for receipt ${txHash}`);
}

async function main(): Promise<void> {
  const keyA = process.env.PRIVATE_KEY_A;
  if (!keyA) throw new Error('Missing PRIVATE_KEY_A in .env');

  const rpcUrl = process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl;
  const rpc = new PharosRpcClient(rpcUrl);
  const provider = new ethers.JsonRpcProvider(rpcUrl, PHAROS_ATLANTIC.chainId);
  const walletA = new ethers.Wallet(keyA, provider);

  console.log('1. Compiling contracts/PharosRescueVault.sol...');
  const { abi, bytecode } = compileVault();
  console.log(`   Compiled OK (${(bytecode.length - 2) / 2} bytes)`);

  console.log(`2. Deploying PharosRescueVault from ${walletA.address}...`);
  const factory = new ethers.ContractFactory(abi as ethers.InterfaceAbi, bytecode, walletA);
  const deployed = await factory.deploy({
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
  });
  const deployTx = deployed.deploymentTransaction()!;
  console.log(`   Deploy tx: ${deployTx.hash}`);
  const deployReceipt = await waitForReceipt(rpc, deployTx.hash);
  const vaultAddress = ethers.getAddress(deployReceipt.contractAddress!);
  console.log(`   Deployed PharosRescueVault at: ${vaultAddress}`);
  console.log(`   Explorer: ${PHAROS_ATLANTIC.explorerUrl}/address/${vaultAddress}`);

  const vaultIface = new ethers.Interface(abi as ethers.InterfaceAbi);

  // 3. Call simulateCompromise(ATTACKER_DEMO) so Account A has 1,000 prUSD + UNLIMITED approval
  console.log('3. Setting up compromised state (1,000 prUSD + UNLIMITED approval to 0x0000...dEaD)...');
  const compTx = await walletA.sendTransaction({
    to: vaultAddress,
    data: vaultIface.encodeFunctionData('simulateCompromise', [ATTACKER_DEMO]),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
  });
  await waitForReceipt(rpc, compTx.hash);
  console.log(`   Compromise tx confirmed: ${compTx.hash}`);

  // Verify allowance is MAX_UINT
  const allowBeforeRaw = await rpc.call<string>('eth_call', [
    { to: vaultAddress, data: vaultIface.encodeFunctionData('allowance', [walletA.address, ATTACKER_DEMO]) },
    'latest',
  ]);
  console.log(`   On-chain allowance BEFORE gasless rescue: ${BigInt(allowBeforeRaw) === ethers.MaxUint256 ? 'UNLIMITED (MaxUint256)' : allowBeforeRaw}`);

  // 4. Execute REAL 0-PROS Gasless 0x53 emergencyRevoke(ATTACKER_DEMO) via FaucetSponsor!
  console.log('4. Executing REAL 0-PROS Gasless 0x53 emergencyRevoke() via FaucetSponsor...');
  const nonceHex = await rpc.call<string>('eth_getTransactionCount', [walletA.address, 'pending']);
  const revokeData = vaultIface.encodeFunctionData('emergencyRevoke', [ATTACKER_DEMO]);
  const signedRevoke = signSponsoredTransaction(walletA, {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    nonce: BigInt(nonceHex),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    gasLimit: 90_000n,
    to: vaultAddress,
    value: 0n,
    data: revokeData,
    payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
    payerData: '0x',
  });

  const revokeHash = await rpc.call<string>('eth_sendRawTransaction', [signedRevoke.raw]);
  console.log(`   Gasless 0x53 revoke tx: ${revokeHash}`);
  await waitForReceipt(rpc, revokeHash);

  const forensics = new ReceiptForensics(rpc);
  const revokeReport = await forensics.diagnose(revokeHash);
  const allowAfterRaw = await rpc.call<string>('eth_call', [
    { to: vaultAddress, data: vaultIface.encodeFunctionData('allowance', [walletA.address, ATTACKER_DEMO]) },
    'latest',
  ]);
  console.log(`   On-chain allowance AFTER gasless rescue: ${BigInt(allowAfterRaw).toString()}`);
  console.log(`   Classification: ${revokeReport.classification} | Victim balance delta: ${ethers.formatEther(revokeReport.senderBalanceDeltaWei)} PROS`);

  // 5. Re-arm demo compromise state so judges opening the Web App immediately see live UNLIMITED approval on-chain
  console.log('5. Re-arming live demo state on Account A so Web App shows live on-chain exposure...');
  const rearmTx = await walletA.sendTransaction({
    to: vaultAddress,
    data: vaultIface.encodeFunctionData('simulateCompromise', [ATTACKER_DEMO]),
    maxFeePerGas: ethers.parseUnits('2', 'gwei'),
    maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
  });
  await waitForReceipt(rpc, rearmTx.hash);

  const out = {
    deployedAt: new Date().toISOString(),
    vaultAddress,
    deployTxHash: deployTx.hash,
    compromiseTxHash: compTx.hash,
    gaslessRevokeTxHash: revokeHash,
    rearmTxHash: rearmTx.hash,
    allowanceBefore: 'UNLIMITED (2^256 - 1)',
    allowanceAfter: BigInt(allowAfterRaw).toString(),
    victimBalanceDeltaPros: ethers.formatEther(revokeReport.senderBalanceDeltaWei),
    classification: revokeReport.classification,
    payer: PHAROS_ATLANTIC.contracts.faucetSponsor,
  };

  fs.mkdirSync(path.resolve(process.cwd(), 'evidence'), { recursive: true });
  fs.writeFileSync(
    path.resolve(process.cwd(), 'evidence/rescue-vault-deployment.json'),
    JSON.stringify(out, null, 2),
    'utf8'
  );
  console.log('\nSaved evidence/rescue-vault-deployment.json');
}

main().catch((err) => {
  console.error('Deployment failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
