// Static Solidity Linter for Pharos willPay(PaymentContext) & Block-STM Parallelism Rules
// Enforces SPONSOR_POLICY_NOTES.md before deploying a sponsor contract

import fs from 'node:fs';
import path from 'node:path';

export interface LintFinding {
  ruleId: string;
  severity: 'ERROR' | 'WARN';
  message: string;
  remediation: string;
}

export interface SponsorLintReport {
  filePath: string;
  hasWillPay: boolean;
  passed: boolean;
  grade: 'A+' | 'B' | 'C' | 'F';
  findings: LintFinding[];
}

function extractWillPayBody(source: string): string | null {
  const match = /function\s+willPay\s*\([^)]*\)[^{;]*\{/.exec(source);
  if (!match) return null;
  let depth = 1;
  let idx = match.index + match[0].length;
  const start = idx;
  while (idx < source.length && depth > 0) {
    const ch = source[idx];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    idx++;
  }
  return source.slice(start, Math.max(start, idx - 1));
}

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

export function lintSponsorSolidity(source: string, filePath = '<inline>.sol'): SponsorLintReport {
  const clean = stripComments(source);
  const findings: LintFinding[] = [];
  const willPayBody = extractWillPayBody(clean);

  if (willPayBody === null) {
    findings.push({
      ruleId: 'MISSING_WILLPAY',
      severity: 'ERROR',
      message: 'No willPay(PaymentContext) function found.',
      remediation: 'Implement ISponsor.willPay(PaymentContext calldata ctx) external returns (bool).',
    });
    return {
      filePath,
      hasWillPay: false,
      passed: false,
      grade: 'F',
      findings,
    };
  }

  // Rule 1: Determinism - ban block.timestamp, block.number, block.coinbase, blockhash, prevrandao, gasleft() inside willPay
  if (/\bblock\.(timestamp|number|prevrandao|difficulty|coinbase)\b|\bblockhash\s*\(|\bgasleft\s*\(/.test(willPayBody)) {
    findings.push({
      ruleId: 'NO_BLOCK_TIME_DEPENDENCY',
      severity: 'ERROR',
      message: 'willPay reads non-deterministic block/gas context (block.timestamp / block.number / coinbase / blockhash / gasleft).',
      remediation: 'Keep willPay deterministic so all Pharos nodes reach identical admission/execution decisions.',
    });
  }

  // Rule 1b: Ban tx.origin inside willPay
  if (/\btx\.origin\b/.test(willPayBody)) {
    findings.push({
      ruleId: 'NO_TX_ORIGIN',
      severity: 'ERROR',
      message: 'willPay uses tx.origin instead of ctx.sender / msg.sender.',
      remediation: 'Validate `ctx.sender == msg.sender` and authorize against `msg.sender`.',
    });
  }

  // Rule 2: Ban SELFDESTRUCT inside willPay (spec forbids it)
  if (/\bselfdestruct\s*\(/.test(willPayBody)) {
    findings.push({
      ruleId: 'NO_SELFDESTRUCT',
      severity: 'ERROR',
      message: 'selfdestruct detected inside willPay.',
      remediation: 'Remove selfdestruct; Pharos rejects any authorization frame that invokes SELFDESTRUCT.',
    });
  }

  // Rule 3: Require ctx.sender == msg.sender validation
  const checksSender =
    /ctx\.sender\s*[!=]=\s*msg\.sender/.test(willPayBody) ||
    /msg\.sender\s*[!=]=\s*ctx\.sender/.test(willPayBody);
  if (!checksSender) {
    findings.push({
      ruleId: 'REQUIRE_SENDER_MATCH',
      severity: 'ERROR',
      message: 'willPay does not verify ctx.sender == msg.sender.',
      remediation: 'Add `if (ctx.sender != msg.sender) return false;` at the top of willPay to prevent direct-call spoofing.',
    });
  }

  // Rule 4: Block-STM Parallelism - detect shared non-mapping scalar storage writes inside willPay
  // Extract only contract-level declarations (brace depth === 1), never function-local variables
  let contractTopLevel = '';
  let braceDepth = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '{') {
      braceDepth++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (braceDepth === 1) {
      contractTopLevel += ch;
    }
  }

  const stateVarRegex =
    /(?:^|;|\n)\s*(?:uint\d*|int\d*|address|bool|bytes\d*)\s+(?:public|private|internal)?\s*(?!constant\b|immutable\b)([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|;)/gm;
  const scalarStateVars = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = stateVarRegex.exec(contractTopLevel)) !== null) {
    const varName = m[1];
    if (varName && !['true', 'false'].includes(varName)) {
      scalarStateVars.add(varName);
    }
  }

  for (const v of scalarStateVars) {
    const writePattern = new RegExp(`\\b${v}\\s*(\\+\\+|--|\\+=|-=|=(?!=))`);
    if (writePattern.test(willPayBody)) {
      findings.push({
        ruleId: 'BLOCK_STM_SERIALIZATION_HAZARD',
        severity: 'ERROR',
        message: `willPay mutates shared scalar state variable '${v}', which serializes all sponsored transactions under Pharos Block-STM.`,
        remediation: `Replace shared slot '${v}' with per-sender mapping(address => uint256), events for metering, or sharded buckets[uint160(msg.sender) % N].`,
      });
    }
  }

  // Rule 5: Warn on external calls inside willPay
  if (/\.(call|delegatecall|staticcall)\s*[({]/.test(willPayBody)) {
    findings.push({
      ruleId: 'NO_EXTERNAL_CALLS',
      severity: 'WARN',
      message: 'Low-level external call detected inside willPay.',
      remediation: 'Avoid external calls in willPay to guarantee determinism and bounded validation gas.',
    });
  }

  const errorCount = findings.filter((f) => f.severity === 'ERROR').length;
  const warnCount = findings.filter((f) => f.severity === 'WARN').length;
  const grade: SponsorLintReport['grade'] =
    errorCount === 0 && warnCount === 0
      ? 'A+'
      : errorCount === 0
        ? 'B'
        : errorCount === 1
          ? 'C'
          : 'F';

  return {
    filePath,
    hasWillPay: true,
    passed: errorCount === 0,
    grade,
    findings,
  };
}

export interface DirectoryLintReport {
  rootDir: string;
  scannedSolFiles: number;
  sponsorFilesFound: number;
  passed: boolean;
  reports: SponsorLintReport[];
}

function collectSolFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'lib' || entry.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSolFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.sol')) {
      out.push(full);
    }
  }
  return out;
}

export function lintSponsorDirectory(dirPath: string): DirectoryLintReport {
  const solFiles = collectSolFiles(dirPath);
  const reports: SponsorLintReport[] = [];

  for (const file of solFiles) {
    const src = fs.readFileSync(file, 'utf8');
    // Only lint contracts that define an actual willPay implementation body
    if (/function\s+willPay\s*\([^)]*\)[^{;]*\{/.test(stripComments(src))) {
      reports.push(lintSponsorSolidity(src, file));
    }
  }

  return {
    rootDir: dirPath,
    scannedSolFiles: solFiles.length,
    sponsorFilesFound: reports.length,
    passed: reports.every((r) => r.passed),
    reports,
  };
}
