// Spec-Compliant Pharos Type 0x53 Sponsored Transaction Codec & Signer
// Follows PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md

import { ethers } from 'ethers';
import { PAYER_AUTH_MAGIC, TX_TYPE_SPONSORED } from './constants.js';
import type { AccessListEntry, DecodedSponsoredTx, SignedSponsoredTx, SponsoredTxParams } from './types.js';

export function rlpUint(value: bigint | number | string): string {
  const n = BigInt(value);
  if (n < 0n) {
    throw new Error(`Negative integer cannot be RLP-encoded: ${value}`);
  }
  if (n === 0n) return '0x';
  let hex = n.toString(16);
  if (hex.length % 2 !== 0) hex = '0' + hex;
  return '0x' + hex;
}

// Strips leading zero bytes from 32-byte ECDSA r/s scalars per EIP-2718 / Pharos RLP rules
export function rlpSignatureScalar(hex32: string): string {
  return rlpUint(BigInt(hex32));
}

function rlpAddress(address: string | null | undefined): string {
  if (!address) return '0x';
  return ethers.getAddress(address).toLowerCase();
}

function rlpAccessList(accessList?: AccessListEntry[]): ethers.RlpStructuredDataish[] {
  return (accessList ?? []).map(({ address, storageKeys }) => [
    rlpAddress(address),
    (storageKeys ?? []).map((k) => ethers.hexlify(ethers.zeroPadValue(k, 32))),
  ]);
}

export function computeSenderDigest(tx: SponsoredTxParams): string {
  const payer = ethers.getAddress(tx.payer);
  if (payer === ethers.ZeroAddress) {
    throw new Error('payer must not be the zero address');
  }
  const payload = ethers.encodeRlp([
    rlpUint(tx.chainId),
    rlpUint(tx.nonce),
    rlpUint(tx.maxPriorityFeePerGas),
    rlpUint(tx.maxFeePerGas),
    rlpUint(tx.gasLimit),
    rlpAddress(tx.to),
    rlpUint(tx.value ?? 0n),
    ethers.hexlify(tx.data ?? '0x'),
    rlpAccessList(tx.accessList),
    rlpAddress(payer),
    ethers.hexlify(tx.payerData ?? '0x'),
  ]);
  return ethers.keccak256(ethers.concat([new Uint8Array([TX_TYPE_SPONSORED]), payload]));
}

export function computeEoaPayerDigest(params: {
  chainId: bigint;
  sender: string;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
}): string {
  const payload = ethers.encodeRlp([
    rlpUint(params.chainId),
    rlpAddress(params.sender),
    rlpUint(params.nonce),
    rlpUint(params.maxPriorityFeePerGas),
    rlpUint(params.maxFeePerGas),
    rlpUint(params.gasLimit),
  ]);
  return ethers.keccak256(
    ethers.concat([new Uint8Array([TX_TYPE_SPONSORED, PAYER_AUTH_MAGIC]), payload])
  );
}

/**
 * Produces the 65-byte ECDSA payer_data (`r || s || y_parity`) for an empty-code EOA payer.
 */
export function signEoaPayerAuthorization(
  payerWallet: ethers.Wallet | ethers.HDNodeWallet,
  params: {
    chainId: bigint;
    sender: string;
    nonce: bigint;
    maxPriorityFeePerGas: bigint;
    maxFeePerGas: bigint;
    gasLimit: bigint;
  }
): string {
  const digest = computeEoaPayerDigest(params);
  const sig = ethers.Signature.from(payerWallet.signingKey.sign(digest));
  return ethers.hexlify(
    ethers.concat([
      ethers.zeroPadValue(sig.r, 32),
      ethers.zeroPadValue(sig.s, 32),
      new Uint8Array([sig.yParity]),
    ])
  );
}

/**
 * Verifies a 65-byte EOA payer_data signature and recovers the payer address.
 */
export function verifyEoaPayerAuthorization(
  params: {
    chainId: bigint;
    sender: string;
    nonce: bigint;
    maxPriorityFeePerGas: bigint;
    maxFeePerGas: bigint;
    gasLimit: bigint;
    expectedPayer: string;
  },
  payerDataHex: string
): { valid: boolean; recoveredPayer: string; reason: string } {
  const bytes = ethers.getBytes(payerDataHex);
  if (bytes.length !== 65) {
    return {
      valid: false,
      recoveredPayer: ethers.ZeroAddress,
      reason: `Expected 65-byte EOA payer_data, got ${bytes.length} bytes.`,
    };
  }
  const r = ethers.hexlify(bytes.slice(0, 32));
  const s = ethers.hexlify(bytes.slice(32, 64));
  const yParityByte = bytes[64];
  if (yParityByte !== 0 && yParityByte !== 1) {
    return {
      valid: false,
      recoveredPayer: ethers.ZeroAddress,
      reason: `Invalid y_parity byte: ${yParityByte} (must be 0x00 or 0x01).`,
    };
  }
  const digest = computeEoaPayerDigest(params);
  const recovered = ethers.recoverAddress(digest, { r, s, yParity: yParityByte as 0 | 1 });
  const expected = ethers.getAddress(params.expectedPayer);
  const valid = recovered.toLowerCase() === expected.toLowerCase();
  return {
    valid,
    recoveredPayer: recovered,
    reason: valid ? 'Valid 65-byte EOA payer authorization.' : `Recovered ${recovered} != expected ${expected}.`,
  };
}

/**
 * Signs a complete type-0x53 transaction where an EOA (including sender == payer) funds gas.
 */
export function signEoaSponsoredTransaction(
  senderWallet: ethers.Wallet | ethers.HDNodeWallet,
  payerWallet: ethers.Wallet | ethers.HDNodeWallet,
  tx: Omit<SponsoredTxParams, 'payer' | 'payerData'>
): SignedSponsoredTx {
  const payerData = signEoaPayerAuthorization(payerWallet, {
    chainId: tx.chainId,
    sender: senderWallet.address,
    nonce: tx.nonce,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
    maxFeePerGas: tx.maxFeePerGas,
    gasLimit: tx.gasLimit,
  });
  return signSponsoredTransaction(senderWallet, {
    ...tx,
    payer: payerWallet.address,
    payerData,
  });
}

export function signSponsoredTransaction(
  senderWallet: ethers.Wallet | ethers.HDNodeWallet,
  tx: SponsoredTxParams
): SignedSponsoredTx {
  const payer = ethers.getAddress(tx.payer);
  if (payer === ethers.ZeroAddress) {
    throw new Error('payer must not be the zero address');
  }
  const payerDataHex = ethers.hexlify(tx.payerData ?? '0x');
  const digest = computeSenderDigest({ ...tx, payer, payerData: payerDataHex });
  const sig = ethers.Signature.from(senderWallet.signingKey.sign(digest));

  const rawBytes = ethers.concat([
    new Uint8Array([TX_TYPE_SPONSORED]),
    ethers.encodeRlp([
      rlpUint(tx.chainId),
      rlpUint(tx.nonce),
      rlpUint(tx.maxPriorityFeePerGas),
      rlpUint(tx.maxFeePerGas),
      rlpUint(tx.gasLimit),
      rlpAddress(tx.to),
      rlpUint(tx.value ?? 0n),
      ethers.hexlify(tx.data ?? '0x'),
      rlpAccessList(tx.accessList),
      rlpAddress(payer),
      payerDataHex,
      rlpUint(sig.yParity),
      rlpSignatureScalar(sig.r),
      rlpSignatureScalar(sig.s),
    ]),
  ]);

  return {
    raw: ethers.hexlify(rawBytes),
    hash: ethers.keccak256(rawBytes),
    sender: senderWallet.address,
    payer,
    payerData: payerDataHex,
  };
}

export function decodeSponsoredTransaction(rawHex: string): DecodedSponsoredTx {
  const bytes = ethers.getBytes(rawHex);
  if (bytes.length < 2 || bytes[0] !== TX_TYPE_SPONSORED) {
    throw new Error(`Expected 0x53 tx type prefix, got 0x${bytes[0]?.toString(16) ?? 'empty'}`);
  }
  const fields = ethers.decodeRlp(ethers.hexlify(bytes.slice(1)));
  if (!Array.isArray(fields) || fields.length !== 14) {
    throw new Error(`Expected 14 RLP fields in 0x53 payload, got ${Array.isArray(fields) ? fields.length : 'non-list'}`);
  }

  const toBig = (val: unknown): bigint => {
    const h = String(val);
    return h === '0x' || h === '' ? 0n : BigInt(h);
  };

  const preimage = ethers.keccak256(
    ethers.concat([new Uint8Array([TX_TYPE_SPONSORED]), ethers.encodeRlp(fields.slice(0, 11))])
  );
  const yParity = (Number(toBig(fields[11])) === 1 ? 1 : 0) as 0 | 1;
  const r = ethers.zeroPadValue(fields[12] === '0x' ? '0x00' : String(fields[12]), 32);
  const s = ethers.zeroPadValue(fields[13] === '0x' ? '0x00' : String(fields[13]), 32);
  const sender = ethers.recoverAddress(preimage, { r, s, yParity });

  const gasLimit = toBig(fields[4]);
  const maxFeePerGas = toBig(fields[3]);
  const rawAccessList = Array.isArray(fields[8]) ? fields[8] : [];
  const accessList: AccessListEntry[] = rawAccessList.map((entry) => {
    const pair = entry as [string, string[]];
    return {
      address: ethers.getAddress(pair[0]),
      storageKeys: (pair[1] ?? []).map((k) => String(k)),
    };
  });

  return {
    type: '0x53',
    hash: ethers.keccak256(bytes),
    chainId: toBig(fields[0]),
    nonce: toBig(fields[1]),
    maxPriorityFeePerGas: toBig(fields[2]),
    maxFeePerGas,
    gasLimit,
    to: fields[5] === '0x' ? null : ethers.getAddress(String(fields[5])),
    value: toBig(fields[6]),
    data: String(fields[7]),
    accessList,
    payer: ethers.getAddress(String(fields[9])),
    payerData: String(fields[10]),
    sender,
    upfrontMaxCostWei: gasLimit * maxFeePerGas,
  };
}
