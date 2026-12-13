// 6-Stage Registry-Aware Preflight Engine & Quota-Aware Gas Optimizer

import { ethers } from 'ethers';
import {
  CHALLENGE_DECISION_NAMES,
  CHALLENGE_SPONSOR_ABI,
  PHAROS_ATLANTIC,
} from './constants.js';
import { SponsorRegistryReader } from './registry.js';
import { signSponsoredTransaction } from './codec.js';
import type { RpcClient } from './rpc.js';
import type {
  GasOptimizationPlan,
  PolicyPreviewResult,
  PreflightDecision,
  PreflightRequest,
  PreflightStageResult,
  SignedSponsoredTx,
} from './types.js';

const challengeIface = new ethers.Interface(CHALLENGE_SPONSOR_ABI);

export type ExternalPolicyHook = (
  req: PreflightRequest
) => Promise<{ allowed: boolean; reason?: string }>;

export interface PreflightOptions {
  chainId?: bigint;
  registryAddress?: string;
  gasBufferPercent?: number;
  naiveGasBaseline?: bigint;
  maxAllowedGasLimit?: bigint;
  defaultPriorityFeeWei?: bigint;
  policyHook?: ExternalPolicyHook;
}

export class SponsorShieldPreflight {
  private readonly rpc: RpcClient;
  private readonly registry: SponsorRegistryReader;
  private readonly chainId: bigint;
  private readonly gasBufferPercent: number;
  private readonly naiveGasBaseline: bigint;
  private readonly maxAllowedGasLimit: bigint;
  private readonly defaultPriorityFeeWei: bigint;
  private readonly policyHook?: ExternalPolicyHook;

  constructor(rpc: RpcClient, options: PreflightOptions = {}) {
    this.rpc = rpc;
    this.registry = new SponsorRegistryReader(rpc, options.registryAddress);
    this.chainId = options.chainId ?? BigInt(PHAROS_ATLANTIC.chainId);
    this.gasBufferPercent = options.gasBufferPercent ?? 12;
    this.naiveGasBaseline = options.naiveGasBaseline ?? 300_000n;
    this.maxAllowedGasLimit = options.maxAllowedGasLimit ?? 500_000n;
    this.defaultPriorityFeeWei = options.defaultPriorityFeeWei ?? 1_000_000_000n; // 1 gwei
    this.policyHook = options.policyHook;
  }

  async evaluate(req: PreflightRequest): Promise<PreflightDecision> {
    const stages: PreflightStageResult[] = [];
    const sender = ethers.getAddress(req.sender);
    const payer = ethers.getAddress(req.payer);
    const to = ethers.getAddress(req.to);
    const value = req.value ?? 0n;
    const data = req.data ?? '0x';
    const payerData = req.payerData ?? '0x';

    // Stage 1: Sender Activation & Value Balance
    const [latestNonceHex, pendingNonceHex, senderBalHex] = await Promise.all([
      this.rpc.call<string>('eth_getTransactionCount', [sender, 'latest']),
      this.rpc.call<string>('eth_getTransactionCount', [sender, 'pending']),
      this.rpc.call<string>('eth_getBalance', [sender, 'latest']),
    ]);
    const latestNonce = BigInt(latestNonceHex);
    const pendingNonce = BigInt(pendingNonceHex);
    const senderBalanceWei = BigInt(senderBalHex);

    if (latestNonce === 0n && senderBalanceWei === 0n) {
      stages.push({
        stage: 'SENDER_ACTIVATION',
        passed: false,
        code: 'SENDER_NOT_ACTIVATED',
        detail: `Sender ${sender} has nonce 0 and 0 PROS balance; not activated on-chain.`,
      });
      return {
        approved: false,
        stage: 'SENDER_ACTIVATION',
        code: 'SENDER_NOT_ACTIVATED',
        reason: 'Sender address is not activated on Pharos Atlantic.',
        remediation: 'Fund the sender once from the Atlantic faucet to activate the account.',
        savedQuotaBurn: false,
        stages,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    if (senderBalanceWei < value) {
      stages.push({
        stage: 'SENDER_ACTIVATION',
        passed: false,
        code: 'INSUFFICIENT_SENDER_VALUE',
        detail: `Sender balance ${ethers.formatEther(senderBalanceWei)} PROS < tx value ${ethers.formatEther(value)} PROS.`,
      });
      return {
        approved: false,
        stage: 'SENDER_ACTIVATION',
        code: 'INSUFFICIENT_SENDER_VALUE',
        reason: 'Sender ordinary balance cannot cover tx value (payers only cover gas).',
        savedQuotaBurn: false,
        stages,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    stages.push({
      stage: 'SENDER_ACTIVATION',
      passed: true,
      code: 'SENDER_ACTIVE',
      detail: `Activated (nonce=${pendingNonce}, balance=${ethers.formatEther(senderBalanceWei)} PROS).`,
    });

    // Stage 2: SponsorRegistry Health Check (lockedBalance, waterLevel, maxGasPrice, withdrawalOf)
    const registryState = await this.registry.getSponsorState(payer);
    if (registryState.isExiting) {
      stages.push({
        stage: 'REGISTRY_HEALTH',
        passed: false,
        code: 'TX_SPONSOR_WITHDRAW_PENDING',
        detail: `Sponsor has pending exit of ${ethers.formatEther(registryState.withdrawPendingAmountWei)} PROS (ready block ${registryState.withdrawReadyBlock}).`,
      });
      return {
        approved: false,
        stage: 'REGISTRY_HEALTH',
        code: 'TX_SPONSOR_WITHDRAW_PENDING',
        reason: 'Sponsor vault has a pending withdrawal and cannot sponsor transactions.',
        remediation: 'Route to a healthy backup sponsor via MultiSponsorRouter.',
        savedQuotaBurn: false,
        stages,
        registry: registryState,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    if (registryState.maxGasPriceWei === 0n || !registryState.aboveWaterLevel) {
      stages.push({
        stage: 'REGISTRY_HEALTH',
        passed: false,
        code: 'TX_SPONSOR_BELOW_WATER_LEVEL',
        detail: `Locked ${ethers.formatEther(registryState.lockedBalanceWei)} PROS < water level ${ethers.formatEther(registryState.estimatedWaterLevelWei)} PROS.`,
      });
      return {
        approved: false,
        stage: 'REGISTRY_HEALTH',
        code: 'TX_SPONSOR_BELOW_WATER_LEVEL',
        reason: 'Sponsor locked balance is below protocol water level.',
        remediation: 'Top up SponsorRegistry vault or route to another sponsor.',
        savedQuotaBurn: false,
        stages,
        registry: registryState,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    stages.push({
      stage: 'REGISTRY_HEALTH',
      passed: true,
      code: 'VAULT_HEALTHY',
      detail: `Locked ${ethers.formatEther(registryState.lockedBalanceWei)} PROS (+${ethers.formatEther(registryState.headroomWei)} headroom), cap ${ethers.formatUnits(registryState.maxGasPriceWei, 'gwei')} gwei, no exit.`,
    });

    // Stage 3: ERC-165 Compliance Check (Advisory on Atlantic v0.19.0; contract payers only require willPay)
    const erc165 = await this.registry.checkErc165Compliance(payer, registryState.isContractPayer);
    stages.push({
      stage: 'ERC165_COMPLIANCE',
      passed: true,
      code: !erc165.applicable
        ? 'EOA_PAYER_EXEMPT'
        : erc165.passed
          ? 'ERC165_ISPONSOR_VERIFIED'
          : 'ERC165_OPTIONAL_V019',
      detail: !erc165.applicable
        ? 'EOA payer (empty code), exempt from ERC-165.'
        : erc165.passed
          ? 'Passed 0x01ffc9a7=true, 0xffffffff=false, 0x1e0cf379=true.'
          : 'Sponsor does not advertise IERC165 (optional on Atlantic v0.19.0; authorization uses willPay 0x1e0cf379 directly).',
    });

    // Stage 4: Policy & Quota Pre-Check (external webhook + on-chain ChallengeSponsor metadata if present)
    if (this.policyHook) {
      const hookResult = await this.policyHook(req);
      if (!hookResult.allowed) {
        stages.push({
          stage: 'POLICY_CHECK',
          passed: false,
          code: 'EXTERNAL_POLICY_DENIED',
          detail: hookResult.reason ?? 'Rejected by external policy webhook.',
        });
        return {
          approved: false,
          stage: 'POLICY_CHECK',
          code: 'EXTERNAL_POLICY_DENIED',
          reason: hookResult.reason ?? 'Blocked by off-chain sponsorship policy.',
          savedQuotaBurn: true,
          stages,
          registry: registryState,
          erc165,
          senderNonce: pendingNonce,
          senderBalanceWei,
        };
      }
    }

    const [networkGasPriceHex, latestBlock] = await Promise.all([
      this.rpc.call<string>('eth_gasPrice', []),
      this.rpc.call<{ baseFeePerGas?: string } | null>('eth_getBlockByNumber', ['latest', false]).catch(() => null),
    ]);
    const networkGasPriceWei = BigInt(networkGasPriceHex);
    // Base-fee-aware fee sizing: 2x baseFeePerGas (clamped to payer cap) avoids 5x upfront quota over-reservation
    const baseFeeWei = latestBlock?.baseFeePerGas ? BigInt(latestBlock.baseFeePerGas) : 0n;
    const optimizedAutoMaxFee =
      baseFeeWei > 0n && baseFeeWei * 2n < networkGasPriceWei
        ? baseFeeWei * 2n
        : networkGasPriceWei;
    const requestedMaxFee = req.maxFeePerGasOverride ?? optimizedAutoMaxFee;
    const clampedToPayerCap = requestedMaxFee > registryState.maxGasPriceWei;
    const effectiveMaxFee = clampedToPayerCap ? registryState.maxGasPriceWei : requestedMaxFee;
    const effectivePriorityFee =
      (req.maxPriorityFeePerGasOverride ?? this.defaultPriorityFeeWei) > effectiveMaxFee
        ? effectiveMaxFee
        : (req.maxPriorityFeePerGasOverride ?? this.defaultPriorityFeeWei);

    if (req.maxFeePerGasOverride && req.maxFeePerGasOverride > registryState.maxGasPriceWei) {
      stages.push({
        stage: 'POLICY_CHECK',
        passed: false,
        code: 'TX_SPONSOR_GASPRICE_TOO_HIGH',
        detail: `Requested maxFeePerGas (${ethers.formatUnits(req.maxFeePerGasOverride, 'gwei')} gwei) exceeds payer cap (${ethers.formatUnits(registryState.maxGasPriceWei, 'gwei')} gwei).`,
      });
      return {
        approved: false,
        stage: 'POLICY_CHECK',
        code: 'TX_SPONSOR_GASPRICE_TOO_HIGH',
        reason: 'Requested maxFeePerGas exceeds SponsorRegistry maxGasPriceOf(payer).',
        remediation: `Clamp maxFeePerGas to <= ${ethers.formatUnits(registryState.maxGasPriceWei, 'gwei')} gwei.`,
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    // Probe ChallengeSponsor-compatible budget/policy getters gracefully
    const policyPreview = await this.probePolicyContract({
      payer,
      sender,
      nonce: pendingNonce,
      gasLimit: req.gasLimitOverride ?? 100_000n,
      maxFeePerGas: effectiveMaxFee,
      maxPriorityFeePerGas: effectivePriorityFee,
      to,
      value,
      data,
      payerData,
    });

    if (policyPreview.supported && !policyPreview.allowed) {
      const code = `POLICY_${(policyPreview.decisionName ?? 'DECLINED').toUpperCase()}`;
      stages.push({
        stage: 'POLICY_CHECK',
        passed: false,
        code,
        detail: policyPreview.reason,
      });
      return {
        approved: false,
        stage: 'POLICY_CHECK',
        code,
        reason: policyPreview.reason,
        remediation: 'Adjust target/selector/gasLimit or route to a sponsor that grants quota to this sender.',
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        policyPreview,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    stages.push({
      stage: 'POLICY_CHECK',
      passed: true,
      code: policyPreview.supported ? 'POLICY_APPROVED' : 'POLICY_NO_PREVIEW_METHOD',
      detail: policyPreview.supported
        ? `Policy preview approved (remaining=${ethers.formatEther(policyPreview.remainingBudgetWei ?? 0n)} PROS).`
        : 'Sponsor does not expose checkPayment(); proceeding to gas estimation & eth_call simulation.',
    });

    // Stage 5: Quota-Aware Gas Optimization & Cap Enforcement
    // Sponsors that cap gasLimit (e.g., ChallengeSponsor=300,000) decline the node's default block-gas ceiling; pass the cap.
    const estimateCeiling =
      policyPreview.maxGasLimitPerTx && policyPreview.maxGasLimitPerTx < this.maxAllowedGasLimit
        ? policyPreview.maxGasLimitPerTx
        : this.maxAllowedGasLimit;

    let estimatedGas: bigint;
    try {
      const estHex = await this.rpc.call<string>('eth_estimateGas', [
        {
          from: sender,
          to,
          data,
          value: ethers.toQuantity(value),
          gas: ethers.toQuantity(estimateCeiling),
          maxFeePerGas: ethers.toQuantity(effectiveMaxFee),
          maxPriorityFeePerGas: ethers.toQuantity(effectivePriorityFee),
          payer,
          payerData,
        },
        'latest',
      ]);
      estimatedGas = BigInt(estHex);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      stages.push({
        stage: 'GAS_OPTIMIZATION',
        passed: false,
        code: 'TARGET_EXECUTION_REVERT',
        detail: `Gas estimation reverted (blocked before burning sponsor quota): ${detail.slice(0, 200)}`,
      });
      return {
        approved: false,
        stage: 'GAS_OPTIMIZATION',
        code: 'TARGET_EXECUTION_REVERT',
        reason: 'Target call reverted during sponsored eth_estimateGas. Blocked to protect sponsor quota.',
        remediation: 'Fix target call inputs (e.g., avoid passing 0 to ReferenceApp.run) before signing.',
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        policyPreview,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    const bufferedGas = (estimatedGas * BigInt(100 + this.gasBufferPercent) + 99n) / 100n;
    const gasLimit = req.gasLimitOverride ?? bufferedGas;
    const effectiveMaxCap =
      policyPreview.maxGasLimitPerTx && policyPreview.maxGasLimitPerTx < this.maxAllowedGasLimit
        ? policyPreview.maxGasLimitPerTx
        : this.maxAllowedGasLimit;

    if (gasLimit > effectiveMaxCap) {
      stages.push({
        stage: 'GAS_OPTIMIZATION',
        passed: false,
        code: 'GAS_LIMIT_EXCEEDS_POLICY_CAP',
        detail: `gasLimit ${gasLimit} exceeds cap ${effectiveMaxCap}.`,
      });
      return {
        approved: false,
        stage: 'GAS_OPTIMIZATION',
        code: 'GAS_LIMIT_EXCEEDS_POLICY_CAP',
        reason: `Computed or overridden gasLimit (${gasLimit}) exceeds allowed cap (${effectiveMaxCap}).`,
        remediation: `Use optimized gasLimit (${bufferedGas}) to prevent phantom quota burn.`,
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        policyPreview,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    const naiveGasLimit =
      this.naiveGasBaseline > gasLimit ? this.naiveGasBaseline : gasLimit;
    const upfrontReserveWei = gasLimit * effectiveMaxFee;
    const naiveUpfrontReserveWei = naiveGasLimit * effectiveMaxFee;
    const savedUpfrontQuotaWei =
      naiveUpfrontReserveWei > upfrontReserveWei
        ? naiveUpfrontReserveWei - upfrontReserveWei
        : 0n;

    const gasPlan: GasOptimizationPlan = {
      estimatedGas,
      gasLimit,
      naiveGasLimit,
      bufferPercent: this.gasBufferPercent,
      maxFeePerGas: effectiveMaxFee,
      maxPriorityFeePerGas: effectivePriorityFee,
      clampedToPayerCap,
      upfrontReserveWei,
      naiveUpfrontReserveWei,
      savedUpfrontQuotaWei,
    };

    if (
      policyPreview.supported &&
      policyPreview.remainingBudgetWei !== undefined &&
      policyPreview.remainingBudgetWei < upfrontReserveWei
    ) {
      stages.push({
        stage: 'GAS_OPTIMIZATION',
        passed: false,
        code: 'INSUFFICIENT_SPONSOR_BUDGET',
        detail: `Upfront reserve ${ethers.formatEther(upfrontReserveWei)} PROS > remaining budget ${ethers.formatEther(policyPreview.remainingBudgetWei)} PROS.`,
      });
      return {
        approved: false,
        stage: 'GAS_OPTIMIZATION',
        code: 'INSUFFICIENT_SPONSOR_BUDGET',
        reason: 'Sender remaining sponsor budget cannot cover upfront gasLimit * maxFeePerGas reservation.',
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        policyPreview,
        gasPlan,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    stages.push({
      stage: 'GAS_OPTIMIZATION',
      passed: true,
      code: 'GAS_OPTIMIZED',
      detail: `est=${estimatedGas}, tightGas=${gasLimit} (+${this.gasBufferPercent}%), reserve=${ethers.formatEther(upfrontReserveWei)} PROS (saved ${ethers.formatEther(savedUpfrontQuotaWei)} PROS vs ${naiveGasLimit} baseline).`,
    });

    // Stage 6: Full Sponsored Execution Simulation (`eth_call` with exact signed params)
    try {
      await this.rpc.call<string>('eth_call', [
        {
          from: sender,
          to,
          data,
          value: ethers.toQuantity(value),
          gas: ethers.toQuantity(gasLimit),
          maxFeePerGas: ethers.toQuantity(effectiveMaxFee),
          maxPriorityFeePerGas: ethers.toQuantity(effectivePriorityFee),
          payer,
          payerData,
        },
        'latest',
      ]);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      stages.push({
        stage: 'EXECUTION_SIMULATION',
        passed: false,
        code: 'TARGET_EXECUTION_REVERT',
        detail: `Sponsored eth_call reverted: ${detail.slice(0, 220)}`,
      });
      return {
        approved: false,
        stage: 'EXECUTION_SIMULATION',
        code: 'TARGET_EXECUTION_REVERT',
        reason: 'Full 0x53 execution simulation reverted. Blocked before signing to save sponsor quota.',
        savedQuotaBurn: true,
        stages,
        registry: registryState,
        erc165,
        policyPreview,
        gasPlan,
        senderNonce: pendingNonce,
        senderBalanceWei,
      };
    }

    stages.push({
      stage: 'EXECUTION_SIMULATION',
      passed: true,
      code: 'SIMULATION_SUCCEEDED',
      detail: 'Full 0x53 sponsored eth_call succeeded with zero revert.',
    });

    return {
      approved: true,
      stage: 'READY',
      code: 'PREFLIGHT_APPROVED',
      reason: 'All 6 preflight firewall stages passed. Safe to sign and broadcast.',
      savedQuotaBurn: false,
      stages,
      registry: registryState,
      erc165,
      policyPreview,
      gasPlan,
      senderNonce: pendingNonce,
      senderBalanceWei,
    };
  }

  async validateAndSign(
    senderWallet: ethers.Wallet | ethers.HDNodeWallet,
    req: Omit<PreflightRequest, 'sender'>
  ): Promise<{ decision: PreflightDecision; signed?: SignedSponsoredTx }> {
    const decision = await this.evaluate({ ...req, sender: senderWallet.address });
    if (!decision.approved || !decision.gasPlan || decision.senderNonce === undefined) {
      return { decision };
    }

    const signed = signSponsoredTransaction(senderWallet, {
      chainId: this.chainId,
      nonce: decision.senderNonce,
      maxPriorityFeePerGas: decision.gasPlan.maxPriorityFeePerGas,
      maxFeePerGas: decision.gasPlan.maxFeePerGas,
      gasLimit: decision.gasPlan.gasLimit,
      to: req.to,
      value: req.value ?? 0n,
      data: req.data ?? '0x',
      payer: req.payer,
      payerData: req.payerData ?? '0x',
    });

    return { decision, signed };
  }

  private async probePolicyContract(params: {
    payer: string;
    sender: string;
    nonce: bigint;
    gasLimit: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    to: string;
    value: bigint;
    data: string;
    payerData: string;
  }): Promise<PolicyPreviewResult> {
    try {
      const ctx = {
        chainId: this.chainId,
        sender: params.sender,
        nonce: params.nonce,
        gasLimit: params.gasLimit,
        maxFeePerGas: params.maxFeePerGas,
        maxPriorityFeePerGas: params.maxPriorityFeePerGas,
        calls: [{ to: params.to, value: params.value, data: params.data }],
        payerData: params.payerData,
      };

      const [checkRaw, grantedRaw, pausedRaw, maxGasRaw] = await Promise.all([
        this.rpc.call<string>('eth_call', [
          { to: params.payer, data: challengeIface.encodeFunctionData('checkPayment', [ctx]) },
          'latest',
        ]),
        this.rpc
          .call<string>('eth_call', [
            { to: params.payer, data: challengeIface.encodeFunctionData('granted', [params.sender]) },
            'latest',
          ])
          .catch(() => null),
        this.rpc
          .call<string>('eth_call', [
            { to: params.payer, data: challengeIface.encodeFunctionData('paused', []) },
            'latest',
          ])
          .catch(() => null),
        this.rpc
          .call<string>('eth_call', [
            { to: params.payer, data: challengeIface.encodeFunctionData('maxGasLimitPerTx', []) },
            'latest',
          ])
          .catch(() => null),
      ]);

      const decodedCheck = challengeIface.decodeFunctionResult('checkPayment', checkRaw);
      const decisionNum = BigInt(decodedCheck[0]);
      const reserveWei = BigInt(decodedCheck[1]);
      const remainingWei = BigInt(decodedCheck[2]);
      const idx = Number(decisionNum);
      const decisionName = CHALLENGE_DECISION_NAMES[idx] ?? `Unknown(${idx})`;
      const granted = grantedRaw ? Boolean(challengeIface.decodeFunctionResult('granted', grantedRaw)[0]) : undefined;
      const paused = pausedRaw ? Boolean(challengeIface.decodeFunctionResult('paused', pausedRaw)[0]) : undefined;
      const maxGasLimitPerTx = maxGasRaw
        ? BigInt(challengeIface.decodeFunctionResult('maxGasLimitPerTx', maxGasRaw)[0] as bigint)
        : undefined;

      return {
        supported: true,
        allowed: idx === 0,
        decisionIndex: idx,
        decisionName,
        reserveWei,
        remainingBudgetWei: remainingWei,
        granted,
        paused,
        maxGasLimitPerTx,
        reason:
          idx === 0
            ? `ChallengeSponsor.checkPayment approved (remaining=${ethers.formatEther(remainingWei)} PROS).`
            : `ChallengeSponsor.checkPayment declined: ${decisionName} (remaining=${ethers.formatEther(remainingWei)} PROS).`,
      };
    } catch {
      return {
        supported: false,
        allowed: true,
        reason: 'Sponsor does not expose ChallengeSponsor checkPayment interface.',
      };
    }
  }
}
