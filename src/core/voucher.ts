// EIP-712 Off-Chain Sponsorship VoucherKit for Pharos 0x53 payerData

import { ethers } from 'ethers';
import { PHAROS_ATLANTIC } from './constants.js';

export interface VoucherDomain {
  name: string;
  version: string;
  chainId: bigint;
  verifyingContract: string;
}

export interface GaslessVoucher {
  sender: string;
  target: string;
  selector: string; // 4-byte hex selector e.g. 0xa444f5e9
  maxGasLimit: bigint;
  deadline: bigint; // unix timestamp seconds
  nonce: bigint;
}

export const VOUCHER_TYPES = {
  GaslessVoucher: [
    { name: 'sender', type: 'address' },
    { name: 'target', type: 'address' },
    { name: 'selector', type: 'bytes4' },
    { name: 'maxGasLimit', type: 'uint64' },
    { name: 'deadline', type: 'uint64' },
    { name: 'nonce', type: 'uint256' },
  ],
};

export function createDefaultVoucherDomain(
  verifyingContract: string,
  chainId: bigint = BigInt(PHAROS_ATLANTIC.chainId)
): VoucherDomain {
  return {
    name: 'PharosGaslessVoucher',
    version: '1',
    chainId,
    verifyingContract: ethers.getAddress(verifyingContract),
  };
}

export async function signGaslessVoucher(
  signer: ethers.Wallet | ethers.HDNodeWallet,
  domain: VoucherDomain,
  voucher: GaslessVoucher
): Promise<string> {
  return signer.signTypedData(
    {
      name: domain.name,
      version: domain.version,
      chainId: domain.chainId,
      verifyingContract: ethers.getAddress(domain.verifyingContract),
    },
    VOUCHER_TYPES,
    {
      sender: ethers.getAddress(voucher.sender),
      target: ethers.getAddress(voucher.target),
      selector: voucher.selector,
      maxGasLimit: voucher.maxGasLimit,
      deadline: voucher.deadline,
      nonce: voucher.nonce,
    }
  );
}

export function verifyGaslessVoucher(
  domain: VoucherDomain,
  voucher: GaslessVoucher,
  signature: string,
  expectedSigner: string,
  nowSeconds = BigInt(Math.floor(Date.now() / 1000))
): { valid: boolean; recoveredSigner: string; reason: string } {
  if (voucher.deadline > 0n && nowSeconds > voucher.deadline) {
    return {
      valid: false,
      recoveredSigner: ethers.ZeroAddress,
      reason: `Voucher expired at ${voucher.deadline} (now=${nowSeconds}).`,
    };
  }

  const recovered = ethers.verifyTypedData(
    {
      name: domain.name,
      version: domain.version,
      chainId: domain.chainId,
      verifyingContract: ethers.getAddress(domain.verifyingContract),
    },
    VOUCHER_TYPES,
    {
      sender: ethers.getAddress(voucher.sender),
      target: ethers.getAddress(voucher.target),
      selector: voucher.selector,
      maxGasLimit: voucher.maxGasLimit,
      deadline: voucher.deadline,
      nonce: voucher.nonce,
    },
    signature
  );

  const expected = ethers.getAddress(expectedSigner);
  if (recovered.toLowerCase() !== expected.toLowerCase()) {
    return {
      valid: false,
      recoveredSigner: recovered,
      reason: `Signer mismatch: recovered ${recovered}, expected ${expected}.`,
    };
  }

  return {
    valid: true,
    recoveredSigner: recovered,
    reason: 'Valid EIP-712 gasless voucher.',
  };
}

export function encodeVoucherPayerData(voucher: GaslessVoucher, signature: string): string {
  return ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'bytes4', 'uint64', 'uint64', 'uint256', 'bytes'],
    [
      ethers.getAddress(voucher.sender),
      ethers.getAddress(voucher.target),
      voucher.selector,
      voucher.maxGasLimit,
      voucher.deadline,
      voucher.nonce,
      signature,
    ]
  );
}

export function decodeVoucherPayerData(payerData: string): {
  voucher: GaslessVoucher;
  signature: string;
} {
  const decoded = ethers.AbiCoder.defaultAbiCoder().decode(
    ['address', 'address', 'bytes4', 'uint64', 'uint64', 'uint256', 'bytes'],
    payerData
  );
  return {
    voucher: {
      sender: ethers.getAddress(String(decoded[0])),
      target: ethers.getAddress(String(decoded[1])),
      selector: String(decoded[2]),
      maxGasLimit: BigInt(decoded[3]),
      deadline: BigInt(decoded[4]),
      nonce: BigInt(decoded[5]),
    },
    signature: String(decoded[6]),
  };
}
