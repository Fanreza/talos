// Canonical AI Tool Definitions & Multi-Framework Schema Exporter (MCP / OpenAI / Anthropic)

export interface TalosToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    required?: string[];
    properties: Record<string, { type: string; description: string }>;
  };
}

export const TALOS_TOOLS: TalosToolDefinition[] = [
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
      'Run an 8-vector automated policy boundary check (0 PROS spent) against any Pharos willPay sponsor contract and return a security grade (A+ to F).',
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

export type ToolExportFormat = 'mcp' | 'openai' | 'anthropic';

export function exportToolSchemas(format: ToolExportFormat): unknown[] {
  if (format === 'openai') {
    return TALOS_TOOLS.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));
  }
  if (format === 'anthropic') {
    return TALOS_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
  }
  return TALOS_TOOLS;
}
