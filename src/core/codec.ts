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
