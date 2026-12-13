// Strict TypeScript Models for Pharos Sponsor Shield

export type FailureClassification =
  | 'SPONSORED_SUCCESS'
  | 'APPROVED_TARGET_REVERTED'
  | 'SPONSOR_POLICY_DECLINED'
  | 'PRE_INCLUSION_RPC_REJECTED'
  | 'PREFLIGHT_BLOCKED';

export type PreflightStage =
  | 'SENDER_ACTIVATION'
  | 'REGISTRY_HEALTH'
  | 'ERC165_COMPLIANCE'
  | 'POLICY_CHECK'
  | 'GAS_OPTIMIZATION'
  | 'EXECUTION_SIMULATION'
  | 'READY';

export interface AccessListEntry {
  address: string;
  storageKeys: string[];
}

export interface SponsoredTxParams {
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: string | null;
  value?: bigint;
  data?: string;
  accessList?: AccessListEntry[];
  payer: string;
  payerData?: string;
}

export interface SignedSponsoredTx {
  raw: string;
  hash: string;
  sender: string;
  payer: string;
  payerData: string;
}

export interface DecodedSponsoredTx {
  type: '0x53';
  hash: string;
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: string | null;
  value: bigint;
  data: string;
  accessList: AccessListEntry[];
  payer: string;
  payerData: string;
  sender: string;
  upfrontMaxCostWei: bigint;
}

export interface SponsorRegistryState {
  sponsor: string;
  codeBytes: number;
  isContractPayer: boolean;
  lockedBalanceWei: bigint;
  maxGasPriceWei: bigint;
  withdrawPendingAmountWei: bigint;
  withdrawReadyBlock: bigint;
  withdrawDelayBlocks: bigint;
  isExiting: boolean;
  estimatedWaterLevelWei: bigint;
  headroomWei: bigint;
  aboveWaterLevel: boolean;
}

export interface Erc165ProbeResult {
  applicable: boolean;
  passed: boolean;
  supportsErc165: boolean;
  rejectsInvalidId: boolean;
  supportsISponsor: boolean;
  error?: string;
}

export interface GasOptimizationPlan {
  estimatedGas: bigint;
  gasLimit: bigint;
  naiveGasLimit: bigint;
  bufferPercent: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  clampedToPayerCap: boolean;
  upfrontReserveWei: bigint;
  naiveUpfrontReserveWei: bigint;
  savedUpfrontQuotaWei: bigint;
}

export interface PolicyPreviewResult {
  supported: boolean;
  allowed: boolean;
  decisionIndex?: number;
  decisionName?: string;
  reserveWei?: bigint;
  remainingBudgetWei?: bigint;
  granted?: boolean;
  paused?: boolean;
  maxGasLimitPerTx?: bigint;
  reason: string;
}

export interface PreflightRequest {
  sender: string;
  payer: string;
  to: string;
  data?: string;
  value?: bigint;
  payerData?: string;
  gasLimitOverride?: bigint;
  maxFeePerGasOverride?: bigint;
  maxPriorityFeePerGasOverride?: bigint;
  policyId?: string;
}

export interface PreflightStageResult {
  stage: Exclude<PreflightStage, 'READY'>;
  passed: boolean;
  code: string;
  detail: string;
}

export interface PreflightDecision {
  approved: boolean;
  stage: PreflightStage;
  code: string;
  reason: string;
  remediation?: string;
  savedQuotaBurn: boolean;
  stages: PreflightStageResult[];
  registry?: SponsorRegistryState;
  erc165?: Erc165ProbeResult;
  policyPreview?: PolicyPreviewResult;
  gasPlan?: GasOptimizationPlan;
  senderNonce?: bigint;
  senderBalanceWei?: bigint;
}

export interface FeeAttributionReport {
  txHash: string;
  explorerUrl: string;
  blockNumber: number;
  transactionIndex: number;
  txType: string;
  status: 'SUCCESS' | 'REVERTED';
  classification: FailureClassification;
  sender: string;
  payer: string | null;
  to: string | null;
  gasLimit: bigint;
  gasUsed: bigint;
  maxFeePerGas: bigint;
  effectiveGasPrice: bigint;
  upfrontReserveWei: bigint;
  actualSettledWei: bigint;
  phantomQuotaBurnWei: bigint;
  senderBalanceBeforeWei: bigint;
  senderBalanceAfterWei: bigint;
  senderBalanceDeltaWei: bigint;
  senderPaidGas: boolean;
  quotaReservedLog?: {
    sender: string;
    nonce: bigint;
    reservedWei: bigint;
    remainingWei: bigint;
  };
  sponsorBudgetBeforeWei?: bigint;
  sponsorBudgetAfterWei?: bigint;
  sponsorBudgetDeltaWei?: bigint;
  summary: string;
}

export interface CompensationEntry {
  txHash: string;
  blockNumber: number;
  sender: string;
  payer: string | null;
  classification: FailureClassification;
  upfrontReserveWei: bigint;
  actualSettledWei: bigint;
  phantomWasteWei: bigint;
  revertCompensationWei: bigint;
  eligibleForRefund: boolean;
  reason: string;
}

export interface CompensationLedgerReport {
  generatedAt: string;
  entries: CompensationEntry[];
  totals: {
    txCount: number;
    revertRefundCount: number;
    totalUpfrontReserveWei: bigint;
    totalActualSettledWei: bigint;
    totalPhantomWasteWei: bigint;
    totalRevertCompensationWei: bigint;
  };
}

export interface SponsorCandidate {
  label: string;
  address: string;
  priority?: number;
}

export interface RouteCandidateResult {
  label: string;
  address: string;
  priority: number;
  decision: PreflightDecision;
}

export interface RouteResult {
  routed: boolean;
  selected?: RouteCandidateResult;
  failedOver: boolean;
  attempts: RouteCandidateResult[];
  reason: string;
}

export interface AuditCheckItem {
  id: string;
  label: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface SponsorAuditReport {
  sponsor: string;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  checkedAt: string;
  networkGasPriceWei: bigint;
  estimatedTxRunway: bigint;
  registry: SponsorRegistryState;
  erc165: Erc165ProbeResult;
  checks: AuditCheckItem[];
}
