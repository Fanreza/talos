import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ethers } from 'ethers';
import {
  computeEoaPayerDigest,
  computeSenderDigest,
  decodeSponsoredTransaction,
  signSponsoredTransaction,
  signEoaPayerAuthorization,
  verifyEoaPayerAuthorization,
  signEoaSponsoredTransaction,
  rlpUint,
  SponsorShieldPreflight,
  ReceiptForensics,
  decodePreInclusionRpcError,
  buildCompensationLedger,
  exportLedgerCsv,
  exportLedgerMarkdown,
  MultiSponsorRouter,
  SponsorTrustAuditor,
  GaslessCircuitBreaker,
  SponsorRedTeamFuzzer,
  lintSponsorSolidity,
  lintSponsorDirectory,
  createDefaultVoucherDomain,
  signGaslessVoucher,
  verifyGaslessVoucher,
  encodeVoucherPayerData,
  decodeVoucherPayerData,
  CachingRpcClient,
  withPharosGasless,
  prepareX402GaslessPayment,
  quoteStablecoinGas,
  AgentSpendPolicy,
  SponsoredNonceManager,
  replaceSponsoredTx,
  waitForSponsoredReceipt,
  MultiRpcClient,
  fromEip1193Provider,
  redactRpcUrl,
  SponsorVaultManager,
  createDeclarativePolicyHook,
  generateParallelSafeSponsorSol,
  formatPrometheusMetrics,
  analyzeConcurrencyOrder,
  scanSponsorBlocks,
  createSponsorGuardMiddleware,
  createFetchSponsorGuardHandler,
  exportToolSchemas,
  WebhookAlertSink,
  formatWebhookPayload,
  signWebhookBody,
  formatOtelSpan,
  formatStructuredLog,
  createViemSponsoredAdapter,
  simulateSponsorMatrix,
  SponsoredBatchExecutor,
  PHAROS_ATLANTIC,
  CHALLENGE_SPONSOR_ABI,
  SPONSOR_REGISTRY_ABI,
  ERC165_ABI,
  WILLPAY_SIGNATURE,
  type RpcClient,
} from '../src/index.js';

const regIface = new ethers.Interface(SPONSOR_REGISTRY_ABI);
const erc165Iface = new ethers.Interface(ERC165_ABI);
const challengeIface = new ethers.Interface(CHALLENGE_SPONSOR_ABI);
const willPayIface = new ethers.Interface([`function ${WILLPAY_SIGNATURE} external returns (bool)`]);

function createMockRpc(overrides: {
  senderNonce?: bigint;
  senderBal?: bigint;
  lockedBalance?: bigint;
  maxGasPrice?: bigint;
  withdrawPending?: bigint;
  policyDecision?: number;
  remainingBudget?: bigint;
  estimateGas?: bigint;
  estimateReverts?: boolean;
  simReverts?: boolean;
  baseFeeGwei?: number;
  willPayAlwaysTrue?: boolean;
}): RpcClient {
  const locked = overrides.lockedBalance ?? ethers.parseEther('410');
  const maxGas = overrides.maxGasPrice ?? ethers.parseUnits('20', 'gwei');
  const withdraw = overrides.withdrawPending ?? 0n;
  const decision = overrides.policyDecision ?? 0;
  const budget = overrides.remainingBudget ?? ethers.parseEther('0.02');
  const baseFee = ethers.parseUnits(String(overrides.baseFeeGwei ?? 1), 'gwei');

  return {
    url: 'mock://atlantic',
    async call<T>(method: string, params: unknown[] = []): Promise<T> {
      if (method === 'eth_getTransactionCount') return ethers.toQuantity(overrides.senderNonce ?? 1n) as T;
      if (method === 'eth_getBalance') return ethers.toQuantity(overrides.senderBal ?? ethers.parseEther('0.02')) as T;
      if (method === 'eth_getCode') return '0x60806040' as T;
      if (method === 'eth_gasPrice') return ethers.toQuantity(ethers.parseUnits('10', 'gwei')) as T;
      if (method === 'eth_getBlockByNumber') {
        return { baseFeePerGas: ethers.toQuantity(baseFee) } as T;
      }
      if (method === 'eth_estimateGas') {
        if (overrides.estimateReverts) throw new Error('execution reverted: ZeroInput()');
        return ethers.toQuantity(overrides.estimateGas ?? 45_000n) as T;
      }
      if (method === 'eth_call') {
        const txObj = params[0] as { to: string; data: string; payer?: string };
        if (txObj.payer) {
          if (overrides.simReverts) throw new Error('execution reverted: ZeroInput()');
          return '0x' as T;
        }
        const toLower = txObj.to.toLowerCase();
        if (toLower === PHAROS_ATLANTIC.contracts.sponsorRegistry.toLowerCase()) {
          if (txObj.data.startsWith(regIface.getFunction('lockedBalanceOf')!.selector)) {
            return regIface.encodeFunctionResult('lockedBalanceOf', [locked]) as T;
          }
          if (txObj.data.startsWith(regIface.getFunction('maxGasPriceOf')!.selector)) {
            return regIface.encodeFunctionResult('maxGasPriceOf', [maxGas]) as T;
          }
          if (txObj.data.startsWith(regIface.getFunction('withdrawalOf')!.selector)) {
            return regIface.encodeFunctionResult('withdrawalOf', [withdraw, withdraw > 0n ? 35000000n : 0n]) as T;
          }
          if (txObj.data.startsWith(regIface.getFunction('getWithdrawDelayBlocks')!.selector)) {
            return regIface.encodeFunctionResult('getWithdrawDelayBlocks', [256n]) as T;
          }
        }
        if (txObj.data.startsWith(erc165Iface.getFunction('supportsInterface')!.selector)) {
          const [id] = erc165Iface.decodeFunctionData('supportsInterface', txObj.data) as [string];
          const ok = id === '0x01ffc9a7' || id === '0x1e0cf379';
          return erc165Iface.encodeFunctionResult('supportsInterface', [ok]) as T;
        }
        if (txObj.data.startsWith(challengeIface.getFunction('checkPayment')!.selector)) {
          return challengeIface.encodeFunctionResult('checkPayment', [decision, 500_000_000_000_000n, budget]) as T;
        }
        if (txObj.data.startsWith(challengeIface.getFunction('granted')!.selector)) {
          return challengeIface.encodeFunctionResult('granted', [budget > 0n]) as T;
        }
        if (txObj.data.startsWith(challengeIface.getFunction('paused')!.selector)) {
          return challengeIface.encodeFunctionResult('paused', [false]) as T;
        }
        if (txObj.data.startsWith(challengeIface.getFunction('maxGasLimitPerTx')!.selector)) {
          return challengeIface.encodeFunctionResult('maxGasLimitPerTx', [300_000n]) as T;
        }
        if (txObj.data.startsWith('0x1e0cf379')) {
          return willPayIface.encodeFunctionResult('willPay', [Boolean(overrides.willPayAlwaysTrue)]) as T;
        }
      }
      throw new Error(`Unhandled mock RPC method: ${method}`);
    },
  };
}

describe('1. 0x53 Codec & Fail-Closed Invariants', () => {
  it('matches official sponsored_transaction.md EIP test vector byte-for-byte', () => {
    const vectorRaw =
      '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';
    const decoded = decodeSponsoredTransaction(vectorRaw);

    expect(decoded.hash).toBe('0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe');
    expect(decoded.chainId).toBe(1337n);
    expect(decoded.sender.toLowerCase()).toBe('0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a');
    expect(decoded.payer.toLowerCase()).toBe('0x1563915e194d8cfba1943570603f7606a3115508');

    expect(
      computeEoaPayerDigest({
        chainId: 1337n,
        sender: decoded.sender,
        nonce: 0n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 10n,
        gasLimit: 50_000n,
      })
    ).toBe('0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143');

    expect(
      computeSenderDigest({
        chainId: 1337n,
        nonce: 0n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 10n,
        gasLimit: 50_000n,
        to: null,
        value: 0n,
        data: '0x6000',
        accessList: [],
        payer: decoded.payer,
        payerData: decoded.payerData,
      })
    ).toBe('0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761');
  });

  it('round-trips contract-payer signed 0x53 tx', () => {
    const wallet = ethers.Wallet.createRandom();
    const signed = signSponsoredTransaction(wallet, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 7n,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 2_000_000_000n,
      gasLimit: 55_000n,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      value: 0n,
      data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      payerData: '0x',
    });

    const decoded = decodeSponsoredTransaction(signed.raw);
    expect(decoded.sender).toBe(wallet.address);
    expect(decoded.upfrontMaxCostWei).toBe(55_000n * 2_000_000_000n);
  });

  it('fails closed on non-0x53 prefix, wrong RLP field count, and zero payer', () => {
    expect(() => decodeSponsoredTransaction('0x02c0')).toThrow(/Expected 0x53/);
    const bad13Fields = ethers.concat([new Uint8Array([0x53]), ethers.encodeRlp(Array(13).fill('0x'))]);
    expect(() => decodeSponsoredTransaction(ethers.hexlify(bad13Fields))).toThrow(/Expected 14 RLP fields/);
    expect(() =>
      signSponsoredTransaction(ethers.Wallet.createRandom(), {
        chainId: 688689n,
        nonce: 0n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 2n,
        gasLimit: 50_000n,
        to: PHAROS_ATLANTIC.contracts.referenceApp,
        payer: ethers.ZeroAddress,
      })
    ).toThrow(/zero address/);
    expect(rlpUint(0n)).toBe('0x');
    expect(rlpUint(15n)).toBe('0x0f');
  });
});

describe('2. 6-Stage Preflight Firewall & Base-Fee Optimizer', () => {
  const sender = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
  const sponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
  const target = PHAROS_ATLANTIC.contracts.referenceApp;

  it('approves valid tx using 2x baseFee (2 gwei) and computes upfront quota savings', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ estimateGas: 45_000n, baseFeeGwei: 1 }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target, data: '0xa444f5e9' });
    expect(res.approved).toBe(true);
    expect(res.gasPlan?.gasLimit).toBe(50_400n);
    expect(res.gasPlan?.maxFeePerGas).toBe(ethers.parseUnits('2', 'gwei'));
    expect(res.gasPlan?.savedUpfrontQuotaWei).toBeGreaterThan(0n);
  });

  it('blocks unactivated sender at Stage 1', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ senderNonce: 0n, senderBal: 0n }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('SENDER_NOT_ACTIVATED');
  });

  it('blocks insufficient sender value at Stage 1', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ senderBal: 100n }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target, value: 1_000n });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('INSUFFICIENT_SENDER_VALUE');
  });

  it('blocks exiting sponsor at Stage 2 (TX_SPONSOR_WITHDRAW_PENDING)', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ withdrawPending: ethers.parseEther('410') }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('TX_SPONSOR_WITHDRAW_PENDING');
  });

  it('blocks sponsor below water level at Stage 2 (TX_SPONSOR_BELOW_WATER_LEVEL)', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ lockedBalance: ethers.parseEther('100') }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('TX_SPONSOR_BELOW_WATER_LEVEL');
  });

  it('blocks maxFeePerGas exceeding payer cap (TX_SPONSOR_GASPRICE_TOO_HIGH)', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ maxGasPrice: ethers.parseUnits('10', 'gwei') }));
    const res = await preflight.evaluate({
      sender,
      payer: sponsor,
      to: target,
      maxFeePerGasOverride: ethers.parseUnits('25', 'gwei'),
    });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('TX_SPONSOR_GASPRICE_TOO_HIGH');
  });

  it('blocks external policy webhook denial at Stage 4', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({}), {
      policyHook: async () => ({ allowed: false, reason: 'KYC check failed' }),
    });
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('EXTERNAL_POLICY_DENIED');
  });

  it('blocks app-level revert at Stage 6 with savedQuotaBurn=true', async () => {
    const preflight = new SponsorShieldPreflight(createMockRpc({ simReverts: true }));
    const res = await preflight.evaluate({ sender, payer: sponsor, to: target });
    expect(res.approved).toBe(false);
    expect(res.code).toBe('TARGET_EXECUTION_REVERT');
    expect(res.savedQuotaBurn).toBe(true);
  });
});

describe('3. MultiSponsorRouter, CircuitBreaker & 1-Line Adapter', () => {
  const sender = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
  const sponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
  const backup = PHAROS_ATLANTIC.contracts.faucetSponsor;
  const target = PHAROS_ATLANTIC.contracts.referenceApp;

  it('fails over automatically when primary sponsor has zero budget', async () => {
    const baseRpc = createMockRpc({});
    const routerRpc: RpcClient = {
      url: 'mock://router',
      async call<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method === 'eth_call') {
          const txObj = params[0] as { to: string; data: string };
          if (txObj.to.toLowerCase() === sponsor.toLowerCase() && txObj.data.startsWith(challengeIface.getFunction('checkPayment')!.selector)) {
            return challengeIface.encodeFunctionResult('checkPayment', [9, 500_000_000_000_000n, 0n]) as T;
          }
          if (txObj.to.toLowerCase() === backup.toLowerCase() && txObj.data.startsWith(challengeIface.getFunction('checkPayment')!.selector)) {
            throw new Error('no checkPayment');
          }
        }
        return baseRpc.call<T>(method, params);
      },
    };

    const router = new MultiSponsorRouter(new SponsorShieldPreflight(routerRpc));
    const result = await router.route(
      { sender, to: target, data: '0xa444f5e9' },
      [
        { label: 'ChallengeSponsor', address: sponsor, priority: 1 },
        { label: 'FaucetSponsor', address: backup, priority: 2 },
      ]
    );
    expect(result.routed).toBe(true);
    expect(result.failedOver).toBe(true);
    expect(result.selected?.label).toBe('FaucetSponsor');
  });

  it('trips GaslessCircuitBreaker OPEN, recovers via HALF_OPEN, and blocks middleware with HTTP 503', async () => {
    const t0 = Date.now();
    const cb = new GaslessCircuitBreaker({ windowSize: 5, maxRevertRate: 0.4, minSamples: 4, cooldownMs: 60_000 });
    cb.recordOutcome(true, t0);
    cb.recordOutcome(false, t0 + 1);
    cb.recordOutcome(false, t0 + 2);
    const snap = cb.recordOutcome(false, t0 + 3);
    expect(snap.state).toBe('OPEN');
    expect(cb.canExecute(t0 + 1000).allowed).toBe(false);

    const mw = createSponsorGuardMiddleware({
      preflight: new SponsorShieldPreflight(createMockRpc({})),
      circuitBreaker: cb,
    });
    let statusCode = 200;
    await mw(
      { body: { sender, payer: sponsor, to: target } },
      { status(c) { statusCode = c; return this; }, json() {} },
      () => {}
    );
    expect(statusCode).toBe(503);

    expect(cb.canExecute(t0 + 65_000).state).toBe('HALF_OPEN');
    expect(cb.recordOutcome(true, t0 + 65_001).state).toBe('CLOSED');
  });

  it('executes 1-line withPharosGasless dry-run cleanly', async () => {
    const wallet = ethers.Wallet.createRandom();
    const client = withPharosGasless(wallet, {
      rpc: createMockRpc({}),
      sponsors: [{ label: 'ChallengeSponsor', address: sponsor, priority: 1 }],
    });
    const res = await client.sendSponsored({ to: target, data: '0xa444f5e9', dryRun: true });
    expect(res.status).toBe('DRY_RUN_READY');
    expect(res.signed?.raw.startsWith('0x53')).toBe(true);
  });
});

describe('4. EIP-712 VoucherKit for payerData', () => {
  it('signs, verifies, encodes, decodes, and enforces expiry/signer on vouchers', async () => {
    const backendSigner = ethers.Wallet.createRandom();
    const domain = createDefaultVoucherDomain(PHAROS_ATLANTIC.contracts.challengeSponsor);
    const voucher = {
      sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
      target: PHAROS_ATLANTIC.contracts.referenceApp,
      selector: '0xa444f5e9',
      maxGasLimit: 120_000n,
      deadline: 2_000_000_000n,
      nonce: 42n,
    };

    const sig = await signGaslessVoucher(backendSigner, domain, voucher);
    const ok = verifyGaslessVoucher(domain, voucher, sig, backendSigner.address, 1_900_000_000n);
    expect(ok.valid).toBe(true);

    const expired = verifyGaslessVoucher(domain, voucher, sig, backendSigner.address, 2_000_000_001n);
    expect(expired.valid).toBe(false);

    const wrongSigner = verifyGaslessVoucher(domain, voucher, sig, ethers.Wallet.createRandom().address, 1_900_000_000n);
    expect(wrongSigner.valid).toBe(false);

    const packed = encodeVoucherPayerData(voucher, sig);
    const unpacked = decodeVoucherPayerData(packed);
    expect(unpacked.voucher.nonce).toBe(42n);
    expect(unpacked.signature).toBe(sig);
  });
});

describe('5. Static Block-STM Solidity Linter & Red-Team Fuzzer', () => {
  it('grades a parallel-safe deterministic willPay contract A+', () => {
    const cleanSol = `
      contract SafeSponsor {
        mapping(address => uint256) public remainingBudgetWei;
        function willPay(PaymentContext calldata ctx) external returns (bool) {
          if (ctx.sender != msg.sender) return false;
          remainingBudgetWei[msg.sender] -= 1;
          return true;
        }
      }
    `;
    const report = lintSponsorSolidity(cleanSol, 'SafeSponsor.sol');
    expect(report.passed).toBe(true);
    expect(report.grade).toBe('A+');
    expect(report.findings.length).toBe(0);
  });

  it('catches Block-STM serialization, block.timestamp, missing sender check, and selfdestruct', () => {
    const badSol = `
      contract BadSponsor {
        uint256 public totalSponsored;
        function willPay(PaymentContext calldata ctx) external returns (bool) {
          if (block.timestamp > 0) {
            totalSponsored++;
          }
          selfdestruct(payable(msg.sender));
          return true;
        }
      }
    `;
    const report = lintSponsorSolidity(badSol, 'BadSponsor.sol');
    expect(report.passed).toBe(false);
    expect(report.grade).toBe('F');
    const rules = report.findings.map((f) => f.ruleId);
    expect(rules).toContain('NO_BLOCK_TIME_DEPENDENCY');
    expect(rules).toContain('NO_SELFDESTRUCT');
    expect(rules).toContain('REQUIRE_SENDER_MATCH');
    expect(rules).toContain('BLOCK_STM_SERIALIZATION_HAZARD');
  });

  it('fuzzes a hardened sponsor as A+ and flags a vulnerable sponsor as F', async () => {
    const safeReport = await new SponsorRedTeamFuzzer(createMockRpc({ willPayAlwaysTrue: false })).fuzz(
      PHAROS_ATLANTIC.contracts.challengeSponsor
    );
    expect(safeReport.grade).toBe('A+');
    expect(safeReport.defendedCount).toBe(8);

    const vulnReport = await new SponsorRedTeamFuzzer(createMockRpc({ willPayAlwaysTrue: true })).fuzz(
      PHAROS_ATLANTIC.contracts.challengeSponsor
    );
    expect(vulnReport.grade).toBe('F');
    expect(vulnReport.defendedCount).toBeLessThan(8);
  });
});

describe('6. Offline Replay Cache, Auditor, Forensics & Compensation Ledger', () => {
  it('records and replays RPC calls deterministically and fails closed on cache miss', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-replay-'));
    try {
      const recorder = new CachingRpcClient({ cacheDir: tmpDir, mode: 'record', inner: createMockRpc({}) });
      const gasPrice = await recorder.call<string>('eth_gasPrice', []);
      expect(gasPrice).toBe(ethers.toQuantity(ethers.parseUnits('10', 'gwei')));

      const replayer = new CachingRpcClient({ cacheDir: tmpDir, mode: 'replay' });
      const replayed = await replayer.call<string>('eth_gasPrice', []);
      expect(replayed).toBe(gasPrice);
      expect(replayer.getHitCount()).toBe(1);

      await expect(replayer.call('eth_blockNumber', [])).rejects.toThrow(/REPLAY_CACHE_MISS/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('audits healthy sponsor as PASS and exiting sponsor as FAIL', async () => {
    const passRep = await new SponsorTrustAuditor(createMockRpc({})).audit(PHAROS_ATLANTIC.contracts.challengeSponsor);
    expect(passRep.verdict).toBe('PASS');

    const failRep = await new SponsorTrustAuditor(
      createMockRpc({ withdrawPending: ethers.parseEther('400') })
    ).audit(PHAROS_ATLANTIC.contracts.challengeSponsor);
    expect(failRep.verdict).toBe('FAIL');
  });

  it('decodes pre-inclusion RPC errors and exports CSV/Markdown compensation ledger', () => {
    const decoded = decodePreInclusionRpcError('RPC error: TX_SPONSOR_BELOW_WATER_LEVEL');
    expect(decoded.matched).toBe(true);
    expect(decoded.code).toBe('TX_SPONSOR_BELOW_WATER_LEVEL');

    const ledger = buildCompensationLedger([
      {
        txHash: '0xabc123',
        explorerUrl: 'https://atlantic.pharosscan.xyz/tx/0xabc123',
        blockNumber: 100,
        transactionIndex: 0,
        txType: '0x53',
        status: 'REVERTED',
        classification: 'APPROVED_TARGET_REVERTED',
        sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
        payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
        to: PHAROS_ATLANTIC.contracts.referenceApp,
        gasLimit: 150_000n,
        gasUsed: 42_000n,
        maxFeePerGas: 10_000_000_000n,
        effectiveGasPrice: 10_000_000_000n,
        upfrontReserveWei: 1_500_000_000_000_000n,
        actualSettledWei: 420_000_000_000_000n,
        phantomQuotaBurnWei: 1_080_000_000_000_000n,
        senderBalanceBeforeWei: ethers.parseEther('0.02'),
        senderBalanceAfterWei: ethers.parseEther('0.02'),
        senderBalanceDeltaWei: 0n,
        senderPaidGas: false,
        summary: 'Approved then reverted',
      },
    ]);

    expect(ledger.totals.revertRefundCount).toBe(1);
    expect(ledger.totals.totalRevertCompensationWei).toBe(1_500_000_000_000_000n);
    expect(exportLedgerCsv(ledger)).toContain('APPROVED_TARGET_REVERTED');
    expect(exportLedgerMarkdown(ledger)).toContain('TOTAL (1 txs)');
  });

  it('rejects reverting payload with HTTP 422 in Relayer Middleware', async () => {
    const mw = createSponsorGuardMiddleware({
      preflight: new SponsorShieldPreflight(createMockRpc({ simReverts: true })),
    });
    let statusCode = 200;
    let payload: unknown;
    await mw(
      { body: { sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46', payer: PHAROS_ATLANTIC.contracts.challengeSponsor, to: PHAROS_ATLANTIC.contracts.referenceApp } },
      { status(code) { statusCode = code; return this; }, json(data) { payload = data; } },
      () => {}
    );
    expect(statusCode).toBe(422);
    expect((payload as { error: string }).error).toBe('TARGET_EXECUTION_REVERT');
  });
});

describe('7. AI Agent Payments (x402 -> 0x53), Stablecoin Quoter & AgentSpendPolicy', () => {
  it('prepares an x402 HTTP 402 payment as a gasless 0x53 ERC-20 transfer', async () => {
    const wallet = ethers.Wallet.createRandom();
    const res = await prepareX402GaslessPayment({
      wallet,
      preflight: new SponsorShieldPreflight(createMockRpc({})),
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      challenge: {
        scheme: 'exact',
        network: 'pharos-atlantic',
        tokenAddress: '0x0000000000000000000000000000000000001234',
        recipient: '0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9',
        amountAtomic: 1_000_000n,
      },
    });
    expect(res.approved).toBe(true);
    expect(res.signed?.raw.startsWith('0x53')).toBe(true);
    expect(res.paymentHeader).toBeTruthy();
  });

  it('quotes 0x53 gas fees in 6-decimal USDC micro-units with markup', () => {
    const quote = quoteStablecoinGas({
      gasLimit: 50_000n,
      maxFeePerGasWei: ethers.parseUnits('2', 'gwei'),
      prosPriceUsd: 0.5,
      markupBps: 1000,
    });
    expect(quote.upfrontReservePros).toBe('0.000100');
    expect(quote.totalChargeUsdcMicro).toBeGreaterThan(0n);
  });

  it('enforces AgentSpendPolicy allowlist, tx cap, spend cap, and kill-switch', async () => {
    const policy = new AgentSpendPolicy({
      maxTxPerSession: 2,
      maxReserveWeiPerSession: ethers.parseEther('0.005'),
      allowedTargets: [PHAROS_ATLANTIC.contracts.referenceApp],
      allowedSelectors: ['0xa444f5e9'],
    });

    const validReq = {
      sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
    };
    expect(policy.evaluateRequest(validReq, ethers.parseEther('0.001')).allowed).toBe(true);
    expect(
      policy.evaluateRequest({ ...validReq, to: '0x000000000000000000000000000000000000dEaD' }).allowed
    ).toBe(false);

    policy.recordSpend(ethers.parseEther('0.003'));
    expect(policy.evaluateRequest(validReq, ethers.parseEther('0.003')).allowed).toBe(false);

    policy.kill();
    expect(policy.evaluateRequest(validReq, 0n).allowed).toBe(false);
  });
});

describe('8. v1.1 Production Lifecycle, MultiRpc, VaultManager, Policy & Scaffold', () => {
  it('allocates sequential nonces without collision under concurrent acquire()', async () => {
    const nm = new SponsoredNonceManager(createMockRpc({ senderNonce: 10n }));
    const addr = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
    const nonces = await Promise.all([nm.acquire(addr), nm.acquire(addr), nm.acquire(addr)]);
    expect(nonces).toEqual([10n, 11n, 12n]);
    nm.reset(addr);
    expect(await nm.acquire(addr)).toBe(10n);
  });

  it('bumps fee +20% at identical nonce in replaceSponsoredTx and clamps to payer cap', async () => {
    const wallet = ethers.Wallet.createRandom();
    const orig = signSponsoredTransaction(wallet, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 5n,
      maxPriorityFeePerGas: ethers.parseUnits('1', 'gwei'),
      maxFeePerGas: ethers.parseUnits('2', 'gwei'),
      gasLimit: 50_000n,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      data: '0xa444f5e9',
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
    });

    const replaced = await replaceSponsoredTx(createMockRpc({}), wallet, orig.raw, {
      feeBumpPercent: 20,
      broadcast: false,
    });
    const dec = decodeSponsoredTransaction(replaced.replacement.raw);
    expect(dec.nonce).toBe(5n);
    expect(dec.maxFeePerGas).toBe(ethers.parseUnits('2.4', 'gwei'));
    expect(replaced.clampedToPayerCap).toBe(false);
  });

  it('returns INCONCLUSIVE_TIMEOUT in waitForSponsoredReceipt when receipt never arrives', async () => {
    const nullReceiptRpc: RpcClient = {
      url: 'mock://pending',
      async call<T>(): Promise<T> {
        return null as T;
      },
    };
    const res = await waitForSponsoredReceipt(nullReceiptRpc, '0xdead', {
      timeoutMs: 30,
      pollIntervalMs: 10,
    });
    expect(res.outcome).toBe('INCONCLUSIVE_TIMEOUT');
  });

  it('fails over automatically in MultiRpcClient when primary RPC errors', async () => {
    const failingRpc: RpcClient = {
      url: 'mock://primary-down',
      async call() {
        throw new Error('HTTP 429 rate limited');
      },
    };
    const multi = new MultiRpcClient([failingRpc, createMockRpc({})]);
    const gasPrice = await multi.call<string>('eth_gasPrice', []);
    expect(gasPrice).toBe(ethers.toQuantity(ethers.parseUnits('10', 'gwei')));
    expect(multi.getActiveUrl()).toBe('mock://atlantic');
  });

  it('encodes SponsorRegistry admin calls and computes required top-up', () => {
    const vm = new SponsorVaultManager();
    expect(vm.encodeSetMaxGasPrice(ethers.parseUnits('20', 'gwei')).data.startsWith('0x')).toBe(true);
    expect(vm.encodeLockFor(PHAROS_ATLANTIC.contracts.challengeSponsor, ethers.parseEther('50')).value).toBe(
      ethers.parseEther('50')
    );
    expect(vm.encodeClaim().data.startsWith('0x')).toBe(true);

    const rec = vm.calculateTopUp(
      {
        sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
        codeBytes: 100,
        isContractPayer: true,
        lockedBalanceWei: ethers.parseEther('405'),
        maxGasPriceWei: ethers.parseUnits('20', 'gwei'),
        withdrawPendingAmountWei: 0n,
        withdrawReadyBlock: 0n,
        withdrawDelayBlocks: 256n,
        isExiting: false,
        estimatedWaterLevelWei: ethers.parseEther('400'),
        headroomWei: ethers.parseEther('5'),
        aboveWaterLevel: true,
      },
      ethers.parseEther('25')
    );
    expect(rec.recommendedTopUpWei).toBe(ethers.parseEther('20'));
    expect(rec.isSafe).toBe(false);
  });

  it('enforces DeclarativePolicyConfig rules via createDeclarativePolicyHook', async () => {
    const hook = createDeclarativePolicyHook({
      name: 'prod-policy',
      allowedTargets: [PHAROS_ATLANTIC.contracts.referenceApp],
      allowedSelectors: ['0xa444f5e9'],
      maxGasLimit: '200000',
    });
    const ok = await hook({
      sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      data: '0xa444f5e900000000',
      gasLimitOverride: 100_000n,
    });
    expect(ok.allowed).toBe(true);

    const badGas = await hook({
      sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
      payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      data: '0xa444f5e900000000',
      gasLimitOverride: 500_000n,
    });
    expect(badGas.allowed).toBe(false);
  });

  it('generates a Block-STM parallel-safe sponsor contract that passes lintSponsorSolidity with A+', () => {
    const sol = generateParallelSafeSponsorSol('MyCustomSponsor');
    const lint = lintSponsorSolidity(sol, 'MyCustomSponsor.sol');
    expect(lint.passed).toBe(true);
    expect(lint.grade).toBe('A+');
    expect(lint.findings.length).toBe(0);
  });
});

describe('9. v1.2 Spec-Complete EOA Payer, EIP-1193 Adapter, Metrics & Concurrency', () => {
  it('signs and verifies 65-byte EOA payer_data and self-sponsored (sender == payer) 0x53 tx', () => {
    const senderWallet = ethers.Wallet.createRandom();
    const payerWallet = ethers.Wallet.createRandom();
    const txFields = {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 3n,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 2_000_000_000n,
      gasLimit: 50_000n,
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      value: 0n,
      data: '0xa444f5e9',
    };

    const signed = signEoaSponsoredTransaction(senderWallet, payerWallet, txFields);
    const decoded = decodeSponsoredTransaction(signed.raw);
    expect(decoded.sender).toBe(senderWallet.address);
    expect(decoded.payer).toBe(payerWallet.address);
    expect(ethers.getBytes(decoded.payerData).length).toBe(65);

    const check = verifyEoaPayerAuthorization(
      { ...txFields, sender: senderWallet.address, expectedPayer: payerWallet.address },
      decoded.payerData
    );
    expect(check.valid).toBe(true);
    expect(check.recoveredPayer).toBe(payerWallet.address);

    // Reject wrong length payer_data
    const bad = verifyEoaPayerAuthorization(
      { ...txFields, sender: senderWallet.address, expectedPayer: payerWallet.address },
      '0x1234'
    );
    expect(bad.valid).toBe(false);

    // Verify self-sponsored (payer == sender) works identically
    const selfPayerData = signEoaPayerAuthorization(senderWallet, {
      ...txFields,
      sender: senderWallet.address,
    });
    expect(
      verifyEoaPayerAuthorization(
        { ...txFields, sender: senderWallet.address, expectedPayer: senderWallet.address },
        selfPayerData
      ).valid
    ).toBe(true);
  });

  it('wraps any EIP-1193 / viem provider via fromEip1193Provider', async () => {
    const adapter = fromEip1193Provider({
      async request({ method }) {
        if (method === 'eth_chainId') return '0xa8231';
        throw new Error('unexpected');
      },
    });
    expect(await adapter.call<string>('eth_chainId')).toBe('0xa8231');
  });

  it('exports valid Prometheus gauge exposition format with circuit breaker metrics', async () => {
    const audit = await new SponsorTrustAuditor(createMockRpc({})).audit(
      PHAROS_ATLANTIC.contracts.challengeSponsor
    );
    const cb = new GaslessCircuitBreaker();
    const prom = formatPrometheusMetrics(audit, cb.getSnapshot());
    expect(prom).toContain('talos_vault_locked_pros');
    expect(prom).toContain('talos_vault_tx_runway');
    expect(prom).toContain('talos_circuit_breaker_state');
  });

  it('reconstructs in-block concurrency race order and detects atMostOneApproved', async () => {
    const sA = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
    const sC = '0x96786BaEd9A2ea5BD8B8A5eF713005721C02cc3C';
    const sponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
    const quotaTopic = challengeIface.getEvent('QuotaReserved')!.topicHash;
    const encodedLog = challengeIface.encodeEventLog('QuotaReserved', [sA, 1n, 100_000n, 900_000n]);

    const raceRpc: RpcClient = {
      url: 'mock://race',
      async call<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method === 'eth_getTransactionByHash') {
          const h = String(params[0]);
          return {
            hash: h,
            type: '0x53',
            from: h === '0x11' ? sA : sC,
            to: PHAROS_ATLANTIC.contracts.referenceApp,
            gas: '0xc350',
            maxFeePerGas: '0x77359400',
            payer: sponsor,
          } as T;
        }
        if (method === 'eth_getTransactionReceipt') {
          const h = String(params[0]);
          return {
            transactionHash: h,
            blockNumber: '0x100',
            transactionIndex: h === '0x11' ? '0x0' : '0x1',
            type: '0x53',
            status: h === '0x11' ? '0x1' : '0x0',
            gasUsed: '0x7530',
            effectiveGasPrice: '0x3b9aca00',
            logs: h === '0x11' ? [{ address: sponsor, topics: [quotaTopic, ...encodedLog.topics.slice(1)], data: encodedLog.data }] : [],
          } as T;
        }
        if (method === 'eth_getBalance') {
          const addr = String(params[0]).toLowerCase();
          const block = String(params[1]);
          if (addr === sC.toLowerCase() && block === '0x100') {
            return ethers.toQuantity(ethers.parseEther('0.02') - 30_000n * 1_000_000_000n) as T;
          }
          return ethers.toQuantity(ethers.parseEther('0.02')) as T;
        }
        if (method === 'eth_call') return '0x0' as T;
        throw new Error(`Unhandled ${method}`);
      },
    };

    const race = await analyzeConcurrencyOrder(raceRpc, ['0x22', '0x11']);
    expect(race.sameBlock).toBe(true);
    expect(race.orderedTxs[0].txHash).toBe('0x11');
    expect(race.orderedTxs[1].txHash).toBe('0x22');
    expect(race.approvedCount).toBe(1);
    expect(race.declinedCount).toBe(1);
    expect(race.atMostOneApproved).toBe(true);
  });

  it('scans multi-block QuotaReserved range in scanSponsorBlocks', async () => {
    const sA = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
    const encodedLog = challengeIface.encodeEventLog('QuotaReserved', [sA, 1n, 500_000_000_000_000n, 1_000_000n]);
    const baseRpc = createMockRpc({});
    const rangeRpc: RpcClient = {
      url: 'mock://range',
      async call<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method === 'eth_getLogs') {
          return [{ blockNumber: '0x200', transactionHash: '0xaa', topics: encodedLog.topics, data: encodedLog.data }] as T;
        }
        return baseRpc.call<T>(method, params);
      },
    };
    const summary = await scanSponsorBlocks(rangeRpc, PHAROS_ATLANTIC.contracts.challengeSponsor, 500, 520);
    expect(summary.activeBlocks).toBe(1);
    expect(summary.totalReservedWei).toBe(500_000_000_000_000n);
  });
});

describe('10. v1.3 Ecosystem Integrations (Fetch Handler, Directory Linter, Tool Schema Export)', () => {
  const sender = '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46';
  const sponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
  const target = PHAROS_ATLANTIC.contracts.referenceApp;

  it('approves valid tx (HTTP 200) and blocks revert (HTTP 422) in Web Standard Fetch handler', async () => {
    const okHandler = createFetchSponsorGuardHandler({
      preflight: new SponsorShieldPreflight(createMockRpc({})),
    });
    const okRes = await okHandler(
      new Request('https://relayer.local/relay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sender, payer: sponsor, to: target, data: '0xa444f5e9' }),
      })
    );
    expect(okRes.status).toBe(200);

    const badHandler = createFetchSponsorGuardHandler({
      preflight: new SponsorShieldPreflight(createMockRpc({ simReverts: true })),
    });
    const badRes = await badHandler(
      new Request('https://relayer.local/relay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sender, payer: sponsor, to: target, data: '0xa444f5e9' }),
      })
    );
    expect(badRes.status).toBe(422);
  });

  it('recursively scans a Solidity directory via lintSponsorDirectory', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'talos-lint-dir-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'GoodSponsor.sol'), generateParallelSafeSponsorSol('GoodSponsor'), 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'Helper.sol'), 'contract Helper { uint256 x; }', 'utf8');
      const rep = lintSponsorDirectory(tmpDir);
      expect(rep.scannedSolFiles).toBe(2);
      expect(rep.sponsorFilesFound).toBe(1);
      expect(rep.passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports all 7 tool definitions in OpenAI, Anthropic, and MCP schemas', () => {
    const openai = exportToolSchemas('openai') as Array<{ type: string; function: { name: string } }>;
    const anthropic = exportToolSchemas('anthropic') as Array<{ name: string; input_schema: unknown }>;
    const mcp = exportToolSchemas('mcp') as Array<{ name: string; inputSchema: unknown }>;
    expect(openai.length).toBe(7);
    expect(openai[0].type).toBe('function');
    expect(anthropic.length).toBe(7);
    expect(anthropic[0].input_schema).toBeTruthy();
    expect(mcp.length).toBe(7);
  });
});

describe('11. v1.4 Security Hardening (uint64 bounds, EIP-2 low-s, tx.origin, URL redaction)', () => {
  it('enforces uint64 bounds and maxFeePerGas >= maxPriorityFeePerGas in codec', () => {
    const wallet = ethers.Wallet.createRandom();
    expect(() =>
      signSponsoredTransaction(wallet, {
        chainId: 1n << 64n,
        nonce: 0n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 2n,
        gasLimit: 50_000n,
        to: PHAROS_ATLANTIC.contracts.referenceApp,
        payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      })
    ).toThrow(/uint64 bounds/);

    expect(() =>
      signSponsoredTransaction(wallet, {
        chainId: 688689n,
        nonce: 0n,
        maxPriorityFeePerGas: 10n,
        maxFeePerGas: 5n,
        gasLimit: 50_000n,
        to: PHAROS_ATLANTIC.contracts.referenceApp,
        payer: PHAROS_ATLANTIC.contracts.challengeSponsor,
      })
    ).toThrow(/maxFeePerGas must be >= maxPriorityFeePerGas/);
  });

  it('rejects high-s (non-EIP-2) signatures in verifyEoaPayerAuthorization', () => {
    const highS = '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140';
    const r = '0x0000000000000000000000000000000000000000000000000000000000000001';
    const badPayerData = ethers.hexlify(ethers.concat([r, highS, new Uint8Array([0])]));
    const res = verifyEoaPayerAuthorization(
      {
        chainId: 688689n,
        sender: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46',
        nonce: 0n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 2n,
        gasLimit: 50_000n,
        expectedPayer: '0x1e2A30A3E7dcaD8816dAB6B9aaA8DDD8820DD7A9',
      },
      badPayerData
    );
    expect(res.valid).toBe(false);
    expect(res.reason).toContain('EIP-2 low-s');
  });

  it('flags tx.origin and gasleft() inside willPay in lintSponsorSolidity', () => {
    const sol = `
      contract OriginSponsor {
        function willPay(PaymentContext calldata ctx) external returns (bool) {
          if (ctx.sender != msg.sender) return false;
          if (tx.origin == msg.sender && gasleft() > 1000) return true;
          return false;
        }
      }
    `;
    const rep = lintSponsorSolidity(sol, 'OriginSponsor.sol');
    expect(rep.passed).toBe(false);
    const rules = rep.findings.map((f) => f.ruleId);
    expect(rules).toContain('NO_TX_ORIGIN');
    expect(rules).toContain('NO_BLOCK_TIME_DEPENDENCY');
  });

  it('redacts embedded API keys in RPC URLs via redactRpcUrl', () => {
    expect(redactRpcUrl('https://pharos-atlantic.g.alchemy.com/v2/abcdef1234567890abcdef')).toBe(
      'https://pharos-atlantic.g.alchemy.com/v2/REDACTED'
    );
    expect(redactRpcUrl('https://rpc.example.com?apiKey=secret123')).toBe(
      'https://rpc.example.com/?REDACTED'
    );
  });
});

describe('12. v1.5 Webhooks, OTel Spans, viem Adapter, Matrix Simulator & Batch Executor', () => {
  it('dispatches HMAC-signed webhooks with cooldown deduplication and Discord/Slack/Telegram formats', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const sink = new WebhookAlertSink({
      url: 'https://hooks.example.com/talos',
      kind: 'generic',
      hmacSecret: 'super-secret',
      cooldownMs: 60_000,
      fetchFn: mockFetch,
    });

    const alert = {
      severity: 'CRITICAL' as const,
      code: 'WITHDRAW_EXIT_DETECTED',
      sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
      message: 'Sponsor initiated 256-block withdrawal.',
      timestamp: '2026-12-14T00:00:00.000Z',
    };

    const r1 = await sink.send(alert, 1000);
    expect(r1.sent).toBe(true);
    expect(r1.suppressedByCooldown).toBe(false);
    expect(r1.signature).toBe(signWebhookBody(JSON.stringify(r1.payload), 'super-secret'));
    expect(calls.length).toBe(1);

    // Within cooldown -> suppressed
    const r2 = await sink.send(alert, 10_000);
    expect(r2.sent).toBe(false);
    expect(r2.suppressedByCooldown).toBe(true);
    expect(calls.length).toBe(1);

    // After cooldown -> sent again
    const r3 = await sink.send(alert, 70_000);
    expect(r3.sent).toBe(true);
    expect(calls.length).toBe(2);

    const discord = formatWebhookPayload(alert, 'discord');
    expect(Array.isArray(discord.embeds)).toBe(true);
    const slack = formatWebhookPayload(alert, 'slack');
    expect(Array.isArray(slack.blocks)).toBe(true);
    const tg = formatWebhookPayload(alert, 'telegram', '12345');
    expect(tg.chat_id).toBe('12345');
  });

  it('produces valid OpenTelemetry span records and structured JSON audit logs', () => {
    const span = formatOtelSpan({
      name: 'talos.preflight',
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_000_120,
      ok: true,
      attributes: { 'pharos.chain_id': 688689, 'pharos.approved': true },
    });
    expect(span.traceId.length).toBe(32);
    expect(span.spanId.length).toBe(16);
    expect(span.status.code).toBe('OK');

    const logLine = formatStructuredLog('preflight', {
      approved: true,
      stage: 'READY',
      code: 'PREFLIGHT_APPROVED',
      reason: 'ok',
      savedQuotaBurn: false,
      stages: [],
    });
    const parsed = JSON.parse(logLine);
    expect(parsed.service).toBe('talos');
    expect(parsed.event).toBe('preflight');
    expect(parsed.approved).toBe(true);
  });

  it('adapts any viem PublicClient/WalletClient via createViemSponsoredAdapter', async () => {
    const mockRpc = createMockRpc({});
    const fakeViemClient = {
      account: { address: '0x25fB52EE1942a3EfEF1732C8125ef953bc475B46' },
      request: async ({ method, params }: { method: string; params?: unknown[] }) =>
        mockRpc.call(method, params ?? []),
    };
    const adapter = createViemSponsoredAdapter(fakeViemClient);
    const decision = await adapter.preflight({
      to: PHAROS_ATLANTIC.contracts.referenceApp,
      data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
    });
    expect(decision.approved).toBe(true);
    expect(decision.gasPlan?.gasLimit).toBeGreaterThan(0n);
  });

  it('simulates sponsor vault runway and revert waste across gas prices in simulateSponsorMatrix', () => {
    const report = simulateSponsorMatrix({
      lockedPros: 500,
      maxGasPriceCapGwei: 20,
      avgGasUsed: 45_000,
      gasPricesGwei: [2, 10],
      revertRates: [0, 0.2],
    });
    expect(report.waterLevelPros).toBe(400);
    expect(report.headroomPros).toBe(100);
    expect(report.scenarios.length).toBe(4);
    const rev20 = report.scenarios.find((s) => s.gasPriceGwei === 10 && s.revertRatePercent === 20)!;
    expect(rev20.wastedRevertPros).toBeGreaterThan(0);
    expect(rev20.effectiveSuccessfulTxs).toBeLessThan(rev20.estimatedTxRunway);
  });

  it('executes managed dry-run batches with monotonic nonces and circuit breaker protection', async () => {
    const wallet = ethers.Wallet.createRandom();
    const rpc = createMockRpc({});
    const executor = new SponsoredBatchExecutor(
      rpc,
      wallet,
      [{ label: 'ChallengeSponsor', address: PHAROS_ATLANTIC.contracts.challengeSponsor, priority: 1 }],
      { circuitBreaker: new GaslessCircuitBreaker({ windowSize: 5, maxRevertRate: 0.5 }) }
    );
    const summary = await executor.executeBatch(
      [
        { id: 'job-1', to: PHAROS_ATLANTIC.contracts.referenceApp, data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001' },
        { id: 'job-2', to: PHAROS_ATLANTIC.contracts.referenceApp, data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000002' },
      ],
      { dryRun: true }
    );
    expect(summary.total).toBe(2);
    expect(summary.succeeded).toBe(2);
    expect(summary.results[0].nonce).toBe(1n);
    expect(summary.results[1].nonce).toBe(2n);
    expect(summary.results[0].raw?.startsWith('0x53')).toBe(true);
  });
});

void ReceiptForensics;
