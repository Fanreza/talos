// SponsorRegistry Vault Administration & Top-Up Calculator

import { ethers } from 'ethers';
import { PHAROS_ATLANTIC } from './constants.js';
import type { SponsorRegistryState } from './types.js';

export const SPONSOR_REGISTRY_WRITE_ABI = [
  'function setMaxGasPrice(uint256 priceWei) external',
  'function lock() external payable',
  'function lockFor(address payer) external payable',
  'function withdraw(uint256 amount) external',
  'function claim() external',
];

const writeIface = new ethers.Interface(SPONSOR_REGISTRY_WRITE_ABI);

export interface VaultTopUpRecommendation {
  sponsor: string;
  currentLockedWei: bigint;
  waterLevelWei: bigint;
  targetHeadroomWei: bigint;
  recommendedTopUpWei: bigint;
  isSafe: boolean;
}

export class SponsorVaultManager {
  public readonly registryAddress: string;

  constructor(registryAddress: string = PHAROS_ATLANTIC.contracts.sponsorRegistry) {
    this.registryAddress = ethers.getAddress(registryAddress);
  }

  encodeSetMaxGasPrice(maxGasPriceWei: bigint): { to: string; data: string } {
    return {
      to: this.registryAddress,
      data: writeIface.encodeFunctionData('setMaxGasPrice', [maxGasPriceWei]),
    };
  }

  encodeLock(amountWei: bigint): { to: string; value: bigint; data: string } {
    return {
      to: this.registryAddress,
      value: amountWei,
      data: writeIface.encodeFunctionData('lock', []),
    };
  }

  encodeLockFor(payer: string, amountWei: bigint): { to: string; value: bigint; data: string } {
    return {
      to: this.registryAddress,
      value: amountWei,
      data: writeIface.encodeFunctionData('lockFor', [ethers.getAddress(payer)]),
    };
  }

  encodeWithdraw(fullLockedAmountWei: bigint): { to: string; data: string } {
    return {
      to: this.registryAddress,
      data: writeIface.encodeFunctionData('withdraw', [fullLockedAmountWei]),
    };
  }

  encodeClaim(): { to: string; data: string } {
    return {
      to: this.registryAddress,
      data: writeIface.encodeFunctionData('claim', []),
    };
  }

  calculateTopUp(
    state: SponsorRegistryState,
    targetHeadroomWei: bigint = ethers.parseEther('25')
  ): VaultTopUpRecommendation {
    const desiredTotal = state.estimatedWaterLevelWei + targetHeadroomWei;
    const recommendedTopUpWei =
      desiredTotal > state.lockedBalanceWei ? desiredTotal - state.lockedBalanceWei : 0n;

    return {
      sponsor: state.sponsor,
      currentLockedWei: state.lockedBalanceWei,
      waterLevelWei: state.estimatedWaterLevelWei,
      targetHeadroomWei,
      recommendedTopUpWei,
      isSafe: state.aboveWaterLevel && !state.isExiting && recommendedTopUpWei === 0n,
    };
  }
}
