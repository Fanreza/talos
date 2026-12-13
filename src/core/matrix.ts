// Deterministic Sponsor Vault Capacity & Stress-Test Matrix Simulator

import { ethers } from 'ethers';
import { PHAROS_ATLANTIC } from './constants.js';

export interface SponsorMatrixInput {
  /** Locked balance in PROS (e.g., 500). */
  lockedPros: number;
  /** SponsorRegistry maxGasPriceOf cap in gwei (e.g., 20). */
  maxGasPriceCapGwei: number;
  /** Average settled gasUsed per tx (default 45_000). */
  avgGasUsed?: number;
  /** Gas price scenarios in gwei (default [2, 10, 20]). */
  gasPricesGwei?: number[];
  /** Revert rate scenarios 0..1 (default [0, 0.05, 0.2]). */
  revertRates?: number[];
  /** Gas buffer percentage above gasUsed (default 12). */
  bufferPercent?: number;
}

export interface SponsorMatrixScenario {
  gasPriceGwei: number;
  revertRatePercent: number;
  waterLevelPros: number;
  headroomPros: number;
  aboveWaterLevel: boolean;
  txCostSettledPros: number;
  txReserveUpfrontPros: number;
  estimatedTxRunway: number;
  wastedRevertPros: number;
  effectiveSuccessfulTxs: number;
}

export interface SponsorMatrixReport {
  lockedPros: number;
  maxGasPriceCapGwei: number;
  waterLevelPros: number;
  headroomPros: number;
  avgGasUsed: number;
  bufferPercent: number;
  scenarios: SponsorMatrixScenario[];
}

export function simulateSponsorMatrix(input: SponsorMatrixInput): SponsorMatrixReport {
  if (input.lockedPros < 0 || input.maxGasPriceCapGwei <= 0) {
    throw new Error('lockedPros must be >= 0 and maxGasPriceCapGwei must be > 0');
  }
  const avgGasUsed = input.avgGasUsed ?? 45_000;
  const bufferPercent = input.bufferPercent ?? 12;
  const gasPrices = input.gasPricesGwei ?? [2, 10, 20];
  const revertRates = input.revertRates ?? [0, 0.05, 0.2];

  const capWei = ethers.parseUnits(String(input.maxGasPriceCapGwei), 'gwei');
  const waterLevelWei = PHAROS_ATLANTIC.waterLevelGasUnits * capWei;
  const waterLevelPros = Number(ethers.formatEther(waterLevelWei));
  const headroomPros = Math.max(input.lockedPros - waterLevelPros, 0);
  const aboveWaterLevel = input.lockedPros >= waterLevelPros;

  const bufferedGasLimit = Math.ceil((avgGasUsed * (100 + bufferPercent)) / 100);
  const scenarios: SponsorMatrixScenario[] = [];

  for (const gwei of gasPrices) {
    const effectiveGwei = Math.min(gwei, input.maxGasPriceCapGwei);
    const txCostSettledPros = (avgGasUsed * effectiveGwei) / 1e9;
    const txReserveUpfrontPros = (bufferedGasLimit * effectiveGwei) / 1e9;
    const runway = aboveWaterLevel && txCostSettledPros > 0 ? Math.floor(headroomPros / txCostSettledPros) : 0;

    for (const revRate of revertRates) {
      const clampedRate = Math.min(Math.max(revRate, 0), 1);
      const wastedRevertPros = Number((runway * clampedRate * txCostSettledPros).toFixed(6));
      const effectiveSuccessfulTxs = Math.floor(runway * (1 - clampedRate));
      scenarios.push({
        gasPriceGwei: effectiveGwei,
        revertRatePercent: Math.round(clampedRate * 100),
        waterLevelPros,
        headroomPros: Number(headroomPros.toFixed(6)),
        aboveWaterLevel,
        txCostSettledPros: Number(txCostSettledPros.toFixed(9)),
        txReserveUpfrontPros: Number(txReserveUpfrontPros.toFixed(9)),
        estimatedTxRunway: runway,
        wastedRevertPros,
        effectiveSuccessfulTxs,
      });
    }
  }

  return {
    lockedPros: input.lockedPros,
    maxGasPriceCapGwei: input.maxGasPriceCapGwei,
    waterLevelPros,
    headroomPros: Number(headroomPros.toFixed(6)),
    avgGasUsed,
    bufferPercent,
    scenarios,
  };
}
