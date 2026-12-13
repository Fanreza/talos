#!/usr/bin/env node
// Pharos 0x53 Model Context Protocol (MCP) Stdio Server
// Plugs directly into Claude Desktop, Cursor, Windsurf, and Antigravity AI Agents.

import readline from 'node:readline';
import { ethers } from 'ethers';
import {
  PHAROS_ATLANTIC,
  REFERENCE_APP_ABI,
  RESCUE_VAULT_ABI,
  PharosRpcClient,
  SponsorShieldPreflight,
  MultiSponsorRouter,
  SponsorTrustAuditor,
  ReceiptForensics,
  SponsorRedTeamFuzzer,
  lintSponsorSolidity,
  quoteStablecoinGas,
  buildCompensationLedger,
} from '../index.js';

const refIface = new ethers.Interface(REFERENCE_APP_ABI);
const rescueIface = new ethers.Interface(RESCUE_VAULT_ABI);
const ATTACKER_DEMO = '0x000000000000000000000000000000000000dEaD';

const RPC_URL = process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.defaultRpcUrl;
const rpc = new PharosRpcClient(RPC_URL);

function stringifySafe(obj: unknown): string {
  return JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
}

const TOOLS = [
  {
    name: 'pharos_audit_sponsor',
    description:
      'Run a 6-point SponsorRegistry & ERC-165 trust audit on any Pharos Atlantic sponsor contract (lockedBalance, water level, withdrawal exit status, maxGasPrice, tx runway).',
    inputSchema: {
      type: 'object',
      properties: {
        sponsorAddress: { type: 'string', description: 'Sponsor contract or EOA address (defaults to ChallengeSponsor)' },
      },
    },
  },
  {
    name: 'pharos_preflight_0x53',
    description:
      'Run the 6-stage Sponsor Shield preflight firewall and base-fee gas optimizer on a Pharos type-0x53 transaction before signing.',
    inputSchema: {
      type: 'object',
      required: ['sender'],
      properties: {
        sender: { type: 'string', description: 'Sender EOA address' },
        sponsor: { type: 'string', description: 'Sponsor address (defaults to ChallengeSponsor)' },
        to: { type: 'string', description: 'Target contract (defaults to ReferenceApp)' },
        data: { type: 'string', description: 'Hex calldata (defaults to ReferenceApp.run(1))' },
      },
    },
  },
  {
    name: 'pharos_route_sponsor',
    description:
      'Evaluate multiple Pharos sponsors in parallel and select the healthiest eligible sponsor with automatic failover.',
    inputSchema: {
      type: 'object',
      required: ['sender'],
      properties: {
        sender: { type: 'string', description: 'Sender EOA address' },
        to: { type: 'string', description: 'Target contract (defaults to ReferenceApp)' },
        data: { type: 'string', description: 'Hex calldata (defaults to ReferenceApp.run(1))' },
      },
    },
  },
  {
    name: 'pharos_diagnose_tx',
    description:
      'Diagnose any Pharos Atlantic type-0x53 transaction hash: 4-way fee attribution, sender vs sponsor balance delta, phantom quota burn, and off-chain revert compensation.',
    inputSchema: {
      type: 'object',
      required: ['txHash'],
      properties: {
        txHash: { type: 'string', description: '66-character 0x transaction hash on Pharos Atlantic' },
      },
    },
  },
  {
    name: 'pharos_fuzz_sponsor',
    description:
      'Run an 8-vector automated red-team security fuzzer (0 PROS spent) against any Pharos willPay sponsor contract and return a security grade (A+ to F).',
    inputSchema: {
      type: 'object',
      properties: {
        sponsorAddress: { type: 'string', description: 'Sponsor contract address (defaults to ChallengeSponsor)' },
      },
    },
  },
  {
    name: 'pharos_lint_sponsor_sol',
    description:
      'Run the static Pharos Block-STM & determinism Solidity linter on a willPay sponsor contract source string before deployment.',
    inputSchema: {
      type: 'object',
      required: ['soliditySource'],
      properties: {
        soliditySource: { type: 'string', description: 'Solidity source code containing willPay(PaymentContext)' },
        filePath: { type: 'string', description: 'Optional label/filename' },
      },
    },
  },
  {
    name: 'pharos_quote_usdc',
    description:
      'Quote a Pharos type-0x53 transaction gas reservation in USDC micro-units (6 decimals) including configurable sponsor markup.',
    inputSchema: {
      type: 'object',
      properties: {
        gasLimit: { type: 'string', description: 'Gas limit (default 50000)' },
        maxFeeGwei: { type: 'string', description: 'Max fee per gas in gwei (default 2)' },
        prosPriceUsd: { type: 'number', description: 'PROS price in USD (default 0.50)' },
        markupBps: { type: 'number', description: 'Sponsor surcharge in bps (default 1000 = 10%)' },
      },
    },
  },
  {
    name: 'pharos_scan_rescue',
    description:
      'Scan a wallet on PharosRescueVault (0x080f...5DA8) for exposed approvals, stranded prUSD balance, activation status, and 0-PROS gasless rescue readiness.',
    inputSchema: {
      type: 'object',
      required: ['walletAddress'],
      properties: {
        walletAddress: { type: 'string', description: 'Wallet address to scan' },
      },
    },
  },
];

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'pharos_audit_sponsor') {
    const addr = String(args.sponsorAddress ?? PHAROS_ATLANTIC.contracts.challengeSponsor);
    return new SponsorTrustAuditor(rpc).audit(addr);
  }

  if (name === 'pharos_preflight_0x53') {
    const sender = String(args.sender);
    const payer = String(args.sponsor ?? PHAROS_ATLANTIC.contracts.challengeSponsor);
    const to = String(args.to ?? PHAROS_ATLANTIC.contracts.referenceApp);
    const data = String(args.data ?? refIface.encodeFunctionData('run', [1n]));
    return new SponsorShieldPreflight(rpc).evaluate({ sender, payer, to, data });
  }

  if (name === 'pharos_route_sponsor') {
    const sender = String(args.sender);
    const to = String(args.to ?? PHAROS_ATLANTIC.contracts.referenceApp);
    const data = String(args.data ?? refIface.encodeFunctionData('run', [1n]));
    return new MultiSponsorRouter(new SponsorShieldPreflight(rpc)).route({ sender, to, data }, [
      { label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 },
      { label: 'FaucetSponsor', address: PHAROS_ATLANTIC.contracts.faucetSponsor, priority: 2 },
      { label: 'TargetedSponsor', address: PHAROS_ATLANTIC.contracts.targetedSponsor, priority: 3 },
    ]);
  }

  if (name === 'pharos_diagnose_tx') {
    const txHash = String(args.txHash);
    const report = await new ReceiptForensics(rpc).diagnose(txHash);
    const ledger = buildCompensationLedger([report]);
    return { report, compensation: ledger.entries[0] };
  }

  if (name === 'pharos_fuzz_sponsor') {
    const addr = String(args.sponsorAddress ?? PHAROS_ATLANTIC.contracts.challengeSponsor);
    return new SponsorRedTeamFuzzer(rpc).fuzz(addr);
  }

  if (name === 'pharos_lint_sponsor_sol') {
    return lintSponsorSolidity(
      String(args.soliditySource ?? ''),
      String(args.filePath ?? '<mcp-input>.sol')
    );
  }

  if (name === 'pharos_quote_usdc') {
    return quoteStablecoinGas({
      gasLimit: BigInt(String(args.gasLimit ?? '50000')),
      maxFeePerGasWei: BigInt(String(args.maxFeeGwei ?? '2')) * 1_000_000_000n,
      prosPriceUsd: typeof args.prosPriceUsd === 'number' ? args.prosPriceUsd : 0.5,
      markupBps: typeof args.markupBps === 'number' ? args.markupBps : 1000,
    });
  }

  if (name === 'pharos_scan_rescue') {
    const wallet = ethers.getAddress(String(args.walletAddress));
    const [nonceHex, balHex, raw] = await Promise.all([
      rpc.call<string>('eth_getTransactionCount', [wallet, 'latest']),
      rpc.call<string>('eth_getBalance', [wallet, 'latest']),
      rpc.call<string>('eth_call', [
        {
          to: PHAROS_ATLANTIC.contracts.rescueVault,
          data: rescueIface.encodeFunctionData('getRescueProfile', [wallet, ATTACKER_DEMO]),
        },
        'latest',
      ]),
    ]);
    const decoded = rescueIface.decodeFunctionResult('getRescueProfile', raw);
    const exposedAllowance = BigInt(decoded[1]);
    return {
      wallet,
      rescueVault: PHAROS_ATLANTIC.contracts.rescueVault,
      activated: BigInt(nonceHex) > 0n || BigInt(balHex) > 0n,
      nativeBalancePros: ethers.formatEther(BigInt(balHex)),
      tokenBalancePrUsd: ethers.formatEther(BigInt(decoded[0])),
      exposedAllowance: exposedAllowance === ethers.MaxUint256 ? 'UNLIMITED' : ethers.formatEther(exposedAllowance),
      rescuesUsed: BigInt(decoded[2]).toString(),
      rescuesRemaining: BigInt(decoded[3]).toString(),
      gaslessRevokeReady: exposedAllowance > 0n,
    };
  }

  throw new Error(`Unknown MCP tool: ${name}`);
}

function sendResponse(id: unknown, result: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}

function sendError(id: unknown, code: number, message: string): void {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: { id?: unknown; method: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, 'Parse error');
    return;
  }

  if (req.method === 'notifications/initialized') return;

  try {
    if (req.method === 'initialize') {
      sendResponse(req.id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'talos-mcp', version: '1.0.0' },
      });
      return;
    }

    if (req.method === 'tools/list') {
      sendResponse(req.id, { tools: TOOLS });
      return;
    }

    if (req.method === 'tools/call') {
      const toolName = String(req.params?.name ?? '');
      const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const output = await handleToolCall(toolName, toolArgs);
      sendResponse(req.id, {
        content: [{ type: 'text', text: stringifySafe(output) }],
      });
      return;
    }

    sendError(req.id, -32601, `Method not found: ${req.method}`);
  } catch (err) {
    sendError(req.id, -32000, err instanceof Error ? err.message : String(err));
  }
});
