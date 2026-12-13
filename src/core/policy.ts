// Declarative Policy Loader (`talos.policy.json`)

import fs from 'node:fs';
import { ethers } from 'ethers';
import type { ExternalPolicyHook } from './preflight.js';
import type { PreflightRequest, SponsorCandidate } from './types.js';

export interface DeclarativePolicyConfig {
  name: string;
  allowedTargets?: string[];
  allowedSelectors?: string[];
  maxGasLimit?: string;
  maxValueWei?: string;
  sponsors?: SponsorCandidate[];
}

export function loadPolicyFile(filePath: string): DeclarativePolicyConfig {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as DeclarativePolicyConfig;
}

export function createDeclarativePolicyHook(config: DeclarativePolicyConfig): ExternalPolicyHook {
  const targets = config.allowedTargets
    ? new Set(config.allowedTargets.map((t) => ethers.getAddress(t).toLowerCase()))
    : null;
  const selectors = config.allowedSelectors
    ? new Set(config.allowedSelectors.map((s) => s.toLowerCase()))
    : null;
  const maxGas = config.maxGasLimit ? BigInt(config.maxGasLimit) : null;
  const maxVal = config.maxValueWei ? BigInt(config.maxValueWei) : 0n;

  return async (req: PreflightRequest) => {
    if (targets && !targets.has(ethers.getAddress(req.to).toLowerCase())) {
      return { allowed: false, reason: `Policy '${config.name}': target ${req.to} is not allowlisted.` };
    }
    if (selectors) {
      const sel = (req.data ?? '0x').slice(0, 10).toLowerCase();
      if (!selectors.has(sel)) {
        return { allowed: false, reason: `Policy '${config.name}': selector ${sel} is not allowlisted.` };
      }
    }
    if ((req.value ?? 0n) > maxVal) {
      return { allowed: false, reason: `Policy '${config.name}': value exceeds maxValueWei (${maxVal}).` };
    }
    if (maxGas !== null && req.gasLimitOverride !== undefined && req.gasLimitOverride > maxGas) {
      return { allowed: false, reason: `Policy '${config.name}': gasLimit exceeds maxGasLimit (${maxGas}).` };
    }
    return { allowed: true };
  };
}
