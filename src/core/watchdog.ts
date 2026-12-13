// Live SponsorRegistry Pool Watchdog & Webhook Alerter
// Adapted from Biconomy Gas Tank low-fund alert & exit monitoring pattern

import { ethers } from 'ethers';
import { SponsorRegistryReader } from './registry.js';
import type { RpcClient } from './rpc.js';
import type { SponsorRegistryState } from './types.js';

export interface WatchdogAlert {
  timestamp: string;
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  code: 'VAULT_HEALTHY' | 'HEADROOM_LOW' | 'BELOW_WATER_LEVEL' | 'WITHDRAW_PENDING';
  sponsor: string;
  message: string;
  state: SponsorRegistryState;
}

export interface WatchdogOptions {
  alertHeadroomWei?: bigint;
  webhookUrl?: string;
  onAlert?: (alert: WatchdogAlert) => void;
}

export class PoolWatchdog {
  private readonly registry: SponsorRegistryReader;
  private readonly alertHeadroomWei: bigint;
  private readonly webhookUrl?: string;
  private readonly onAlert?: (alert: WatchdogAlert) => void;

  constructor(rpc: RpcClient, options: WatchdogOptions = {}, registryAddress?: string) {
    this.registry = new SponsorRegistryReader(rpc, registryAddress);
    this.alertHeadroomWei = options.alertHeadroomWei ?? ethers.parseEther('15');
    this.webhookUrl = options.webhookUrl;
    this.onAlert = options.onAlert;
  }

  async checkOnce(sponsorAddress: string): Promise<WatchdogAlert> {
    const state = await this.registry.getSponsorState(sponsorAddress);
    const timestamp = new Date().toISOString();

    let alert: WatchdogAlert;
    if (state.isExiting) {
      alert = {
        timestamp,
        severity: 'CRITICAL',
        code: 'WITHDRAW_PENDING',
        sponsor: state.sponsor,
        message: `Sponsor ${state.sponsor} initiated withdrawal of ${ethers.formatEther(state.withdrawPendingAmountWei)} PROS (ready block ${state.withdrawReadyBlock}). Sponsorship halted!`,
        state,
      };
    } else if (!state.aboveWaterLevel) {
      alert = {
        timestamp,
        severity: 'CRITICAL',
        code: 'BELOW_WATER_LEVEL',
        sponsor: state.sponsor,
        message: `Sponsor ${state.sponsor} locked balance (${ethers.formatEther(state.lockedBalanceWei)} PROS) dropped below water level (${ethers.formatEther(state.estimatedWaterLevelWei)} PROS).`,
        state,
      };
    } else if (state.headroomWei < this.alertHeadroomWei) {
      alert = {
        timestamp,
        severity: 'WARN',
        code: 'HEADROOM_LOW',
        sponsor: state.sponsor,
        message: `Sponsor ${state.sponsor} headroom is low: ${ethers.formatEther(state.headroomWei)} PROS above water level.`,
        state,
      };
    } else {
      alert = {
        timestamp,
        severity: 'INFO',
        code: 'VAULT_HEALTHY',
        sponsor: state.sponsor,
        message: `Sponsor ${state.sponsor} healthy: ${ethers.formatEther(state.lockedBalanceWei)} PROS locked (+${ethers.formatEther(state.headroomWei)} PROS headroom).`,
        state,
      };
    }

    this.onAlert?.(alert);

    if (this.webhookUrl && alert.severity !== 'INFO') {
      await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...alert,
          state: {
            ...alert.state,
            lockedBalanceWei: alert.state.lockedBalanceWei.toString(),
            maxGasPriceWei: alert.state.maxGasPriceWei.toString(),
            withdrawPendingAmountWei: alert.state.withdrawPendingAmountWei.toString(),
            withdrawReadyBlock: alert.state.withdrawReadyBlock.toString(),
            withdrawDelayBlocks: alert.state.withdrawDelayBlocks.toString(),
            estimatedWaterLevelWei: alert.state.estimatedWaterLevelWei.toString(),
            headroomWei: alert.state.headroomWei.toString(),
          },
        }),
      }).catch(() => {
        // non-fatal webhook delivery failure
      });
    }

    return alert;
  }
}
