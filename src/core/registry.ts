// SponsorRegistry Reader & ERC-165 3-Probe Compliance Checker

import { ethers } from 'ethers';
import {
  ERC165_ABI,
  ERC165_INTERFACE_ID,
  ERC165_INVALID_ID,
  PHAROS_ATLANTIC,
  SPONSOR_REGISTRY_ABI,
  WILLPAY_SELECTOR,
} from './constants.js';
import type { RpcClient } from './rpc.js';
import type { Erc165ProbeResult, SponsorRegistryState } from './types.js';

const registryIface = new ethers.Interface(SPONSOR_REGISTRY_ABI);
const erc165Iface = new ethers.Interface(ERC165_ABI);

export class SponsorRegistryReader {
  private readonly rpc: RpcClient;
  private readonly registryAddress: string;
  private readonly waterLevelGasUnits: bigint;

  constructor(
    rpc: RpcClient,
    registryAddress: string = PHAROS_ATLANTIC.contracts.sponsorRegistry,
    waterLevelGasUnits: bigint = PHAROS_ATLANTIC.waterLevelGasUnits
  ) {
    this.rpc = rpc;
    this.registryAddress = ethers.getAddress(registryAddress);
    this.waterLevelGasUnits = waterLevelGasUnits;
  }

  async getSponsorState(sponsorAddress: string, blockTag = 'latest'): Promise<SponsorRegistryState> {
    const sponsor = ethers.getAddress(sponsorAddress);

    const [code, lockedRaw, maxGasRaw, withdrawRaw, delayRaw] = await Promise.all([
      this.rpc.call<string>('eth_getCode', [sponsor, blockTag]),
      this.rpc.call<string>('eth_call', [
        { to: this.registryAddress, data: registryIface.encodeFunctionData('lockedBalanceOf', [sponsor]) },
        blockTag,
      ]),
      this.rpc.call<string>('eth_call', [
        { to: this.registryAddress, data: registryIface.encodeFunctionData('maxGasPriceOf', [sponsor]) },
        blockTag,
      ]),
      this.rpc.call<string>('eth_call', [
        { to: this.registryAddress, data: registryIface.encodeFunctionData('withdrawalOf', [sponsor]) },
        blockTag,
      ]),
      this.rpc
        .call<string>('eth_call', [
          { to: this.registryAddress, data: registryIface.encodeFunctionData('getWithdrawDelayBlocks', []) },
          blockTag,
        ])
        .catch(() => '0x100'), // fallback 256 blocks
    ]);

    const codeBytes = code && code.length > 2 ? (code.length - 2) / 2 : 0;
    const lockedBalanceWei = BigInt(registryIface.decodeFunctionResult('lockedBalanceOf', lockedRaw)[0]);
    const maxGasPriceWei = BigInt(registryIface.decodeFunctionResult('maxGasPriceOf', maxGasRaw)[0]);
    const withdrawDecoded = registryIface.decodeFunctionResult('withdrawalOf', withdrawRaw);
    const withdrawPendingAmountWei = BigInt(withdrawDecoded[0]);
    const withdrawReadyBlock = BigInt(withdrawDecoded[1]);
    const withdrawDelayBlocks =
      delayRaw && delayRaw.length > 2
        ? BigInt(delayRaw)
        : 256n;

    const estimatedWaterLevelWei = this.waterLevelGasUnits * maxGasPriceWei;
    const headroomWei = lockedBalanceWei - estimatedWaterLevelWei;

    return {
      sponsor,
      codeBytes,
      isContractPayer: codeBytes > 0,
      lockedBalanceWei,
      maxGasPriceWei,
      withdrawPendingAmountWei,
      withdrawReadyBlock,
      withdrawDelayBlocks,
      isExiting: withdrawPendingAmountWei > 0n,
      estimatedWaterLevelWei,
      headroomWei,
      aboveWaterLevel: maxGasPriceWei > 0n && lockedBalanceWei >= estimatedWaterLevelWei,
    };
  }

  async checkErc165Compliance(sponsorAddress: string, isContractPayer: boolean): Promise<Erc165ProbeResult> {
    if (!isContractPayer) {
      return {
        applicable: false,
        passed: true,
        supportsErc165: false,
        rejectsInvalidId: false,
        supportsISponsor: false,
      };
    }

    const sponsor = ethers.getAddress(sponsorAddress);
    const probe = async (interfaceId: string): Promise<boolean> => {
      const raw = await this.rpc.call<string>('eth_call', [
        {
          to: sponsor,
          data: erc165Iface.encodeFunctionData('supportsInterface', [interfaceId]),
        },
        'latest',
      ]);
      // Canonical 32-byte ABI boolean check per Pharos spec
      if (!raw || raw.length !== 66) return false;
      const val = Boolean(erc165Iface.decodeFunctionResult('supportsInterface', raw)[0]);
      return val;
    };

    try {
      const [supportsErc165, supportsInvalid, supportsISponsor] = await Promise.all([
        probe(ERC165_INTERFACE_ID),
        probe(ERC165_INVALID_ID),
        probe(WILLPAY_SELECTOR),
      ]);
      const rejectsInvalidId = !supportsInvalid;
      return {
        applicable: true,
        passed: supportsErc165 && rejectsInvalidId && supportsISponsor,
        supportsErc165,
        rejectsInvalidId,
        supportsISponsor,
      };
    } catch (err) {
      return {
        applicable: true,
        passed: false,
        supportsErc165: false,
        rejectsInvalidId: false,
        supportsISponsor: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
