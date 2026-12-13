// Pharos Atlantic Testnet v0.19.0 Protocol Constants & ABIs

export const PHAROS_ATLANTIC = {
  chainId: 688689,
  chainIdHex: '0xa8231',
  tokenSymbol: 'PROS',
  defaultRpcUrl: 'https://atlantic.dplabs-internal.com',
  explorerUrl: 'https://atlantic.pharosscan.xyz',
  contracts: {
    sponsorRegistry: '0x6971878d08a820dcd2ac83a879752788ade4f6c5',
    challengeSponsor: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
    referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
    faucetSponsor: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356',
    targetedSponsor: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66',
    rescueVault: '0x080f823aa5D07217A3170C6Cc0915c8EaeD65DA8',
  },
  // Calibrated to Atlantic v0.19.0 water level: ~200 PROS at 10 gwei, ~400 PROS at 20 gwei
  waterLevelGasUnits: 20_000_000_000n,
} as const;

export const TX_TYPE_SPONSORED = 0x53;
export const PAYER_AUTH_MAGIC = 0x00;

export const WILLPAY_SIGNATURE =
  'willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))';
export const WILLPAY_SELECTOR = '0x1e0cf379';
export const ERC165_INTERFACE_ID = '0x01ffc9a7';
export const ERC165_INVALID_ID = '0xffffffff';
export const REFERENCE_RUN_SELECTOR = '0xa444f5e9';

export const CHALLENGE_DECISION_NAMES: readonly string[] = [
  'Approved',
  'Paused',
  'WrongChain',
  'SenderMismatch',
  'NotSingleCall',
  'WrongTarget',
  'NonZeroValue',
  'WrongSelector',
  'GasLimitTooHigh',
  'InsufficientBudget',
];

export const SPONSOR_REGISTRY_ABI = [
  'function lockedBalanceOf(address sponsor) view returns (uint256)',
  'function maxGasPriceOf(address sponsor) view returns (uint256)',
  'function withdrawalOf(address sponsor) view returns (uint256 amount, uint256 readyBlock)',
  'function getWithdrawDelayBlocks() view returns (uint256)',
];

export const ERC165_ABI = [
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
];

export const CHALLENGE_SPONSOR_ABI = [
  'function paused() view returns (bool)',
  'function allowedTarget() view returns (address)',
  'function allowedSelector() view returns (bytes4)',
  'function maxGasLimitPerTx() view returns (uint64)',
  'function remainingBudgetWei(address account) view returns (uint256)',
  'function granted(address account) view returns (bool)',
  'function checkPayment((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) view returns (uint8 decision, uint256 reserveWei, uint256 remainingWei)',
  'event QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)',
];

export const REFERENCE_APP_ABI = [
  'function run(uint256 n) external returns (uint256)',
];

export const RESCUE_VAULT_ABI = [
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function rescueCount(address account) view returns (uint256)',
  'function getRescueProfile(address account, address suspectedSpender) view returns (uint256 tokenBalance, uint256 exposedAllowance, uint256 rescuesUsed, uint256 rescuesRemaining, address flaggedSpender)',
  'function simulateCompromise(address attacker) external',
  'function emergencyRevoke(address attacker) external returns (bool)',
  'function rescueTransfer(address safeVault, uint256 amount) external returns (bool)',
];

export const PRE_INCLUSION_RPC_ERRORS: Record<string, { code: string; remediation: string }> = {
  TX_SPONSOR_BELOW_WATER_LEVEL: {
    code: 'TX_SPONSOR_BELOW_WATER_LEVEL',
    remediation: 'Top up SponsorRegistry lockedBalance above waterLevel (M * G * maxGasPrice) or route to a healthy backup sponsor.',
  },
  TX_SPONSOR_GASPRICE_TOO_HIGH: {
    code: 'TX_SPONSOR_GASPRICE_TOO_HIGH',
    remediation: 'Clamp maxFeePerGas to <= SponsorRegistry.maxGasPriceOf(payer) or raise the payer vault cap.',
  },
  TX_SPONSOR_WITHDRAW_PENDING: {
    code: 'TX_SPONSOR_WITHDRAW_PENDING',
    remediation: 'Sponsor has an active withdrawal exit; route immediately to a healthy backup sponsor.',
  },
  TX_GAS_PAYER_AUTH_NULL: {
    code: 'TX_GAS_PAYER_AUTH_NULL',
    remediation: 'Provide valid 65-byte EOA payer signature in payerData or target a contract payer implementing ISponsor.',
  },
  TX_DECODE_FAILED: {
    code: 'TX_DECODE_FAILED',
    remediation: 'Strip leading zero bytes from RLP integer scalars (especially ECDSA r and s) in the 14-field 0x53 payload.',
  },
};
