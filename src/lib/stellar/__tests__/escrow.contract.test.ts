// @vitest-environment node
// stellar-base XDR needs Node typed arrays; jsdom has its own Uint8Array realm
// (same pattern as createContract/escrow.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE_FEE, nativeToScVal, scValToNative, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import {
  formatStroops,
  extractContractErrorCode,
  CONTRACT_ERRORS,
  getContract,
  getEscrowContract,
  escrowIdScVal,
  getMilestoneDue,
  getMilestoneDues,
  listPartyEscrowIds,
  getEscrowSummaries,
  decodeEscrowSummary,
  SUMMARY_BATCH_CAP,
  buildDepositTx,
  buildReleaseTx,
  buildSetMilestoneDueTx,
  buildReclaimOverdueTx,
  buildCancelTx,
  buildOpenDisputeTx,
  buildResolveDisputeTx,
  buildSubmitEvidenceTx,
  getEvidence,
  decodeEvidenceList,
  buildSubmitMilestoneTx,
  buildClaimMilestoneTx,
  getMilestoneStatus,
  getReviewWindow,
  TX_TIMEOUT_SECONDS,
  decodeEscrow,
  EscrowDecodeError,
  escrowStorageLedgerKey,
  getEscrowStorageTtl,
  STORAGE_TTL_WARNING_LEDGERS,
} from '../escrow';
import { simulateRead, NETWORK_PASSPHRASE } from '../rpc';
import { CONTRACT_ERRORS as sharedNames, escrowErrorMessage } from '../errors';
import {
  EVIDENCE_HASH_BYTES,
  EvidenceError,
  hexToBytes,
} from '../../evidence';
import { createFakeSoroban, installFakeSoroban } from '@/test/fakeSoroban';

// One merged mock for ../rpc: the transaction builders talk to the chain
// through getRpcServer(), swapped for the fake Soroban server (see
// src/test/fakeSoroban.ts) so no network is touched, while getContract
// reads go through simulateRead, stubbed here for the unit tests below.
vi.mock('../rpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rpc')>();
  const fake = await import('@/test/fakeSoroban');
  return {
    ...fake.rpcModuleWithFake(actual),
    simulateRead: vi.fn(),
  };
});

const escrowFixture = (overrides: Record<string, unknown> = {}) => {
  const fields: Record<string, unknown> = {
    client: 'GCLIENT',
    freelancer: 'GFREELANCER',
    token: 'CTOKEN',
    total_amount: 2n ** 100n,
    funded_amount: 0n,
    released_amount: 0n,
    status: ['Created'],
    milestones: [{ title: 'Build', amount: -(2n ** 100n), released: false }],
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) delete fields[key];
  }
  return nativeToScVal(fields);
};
const CLIENT_ADDR = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

describe('getMilestoneDue', () => {
  const mockSimulateRead = vi.mocked(simulateRead);

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it('decodes a u64 deadline into unix seconds and passes u32 id and index', async () => {
    mockSimulateRead.mockResolvedValue(
      xdr.ScVal.scvU64(BigInt(1_772_721_000)) as xdr.ScVal,
    );

    const due = await getMilestoneDue(42, 3);

    expect(due).toBe(1_772_721_000);
    expect(mockSimulateRead).toHaveBeenCalledTimes(1);
    const [method, args] = mockSimulateRead.mock.calls[0];
    expect(method).toBe('get_milestone_due');
    expect(args).toHaveLength(2);
    expect((args[0] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvU32(42).toXDR('base64'),
    );
    expect((args[1] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvU32(3).toXDR('base64'),
    );
  });

  it('returns null when the contract reports no deadline (void retval)', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVoid());
    await expect(getMilestoneDue(7, 0)).resolves.toBeNull();
  });

  it('rejects with the shared message when the read fails', async () => {
    mockSimulateRead.mockRejectedValue(new Error('HostError: Error(Contract, #5)'));
    await expect(getMilestoneDue(9, 1)).rejects.toThrow(escrowErrorMessage(5)!);
  });

  it('per-milestone failures collapse to null instead of failing the whole vector', async () => {
    mockSimulateRead.mockRejectedValue(new Error('transient RPC error'));
    await expect(getMilestoneDues(3, 2)).resolves.toEqual([null, null]);
    expect(mockSimulateRead).toHaveBeenCalledTimes(2);
  });
});

describe('due-date and reclaim transaction builders', () => {
  beforeEach(() => {
    installFakeSoroban(createFakeSoroban());
  });
  afterEach(() => {
    installFakeSoroban(null);
  });

  const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

  /** Decode a built tx into its invoked function name and ScVal args. */
  function decodeInvocation(built: { xdr: string; networkPassphrase: string }) {
    const tx = TransactionBuilder.fromXDR(built.xdr, built.networkPassphrase) as Transaction;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const invoke = (tx.operations[0] as any).func?.invokeContract;
    expect(invoke).toBeTruthy();
    const name = String(invoke.functionName);
    const args: xdr.ScVal[] = invoke.args;
    return { name, args };
  }

  it('builds set_milestone_due with the full u64 deadline vector', async () => {
    const built = await buildSetMilestoneDueTx(5, [1_772_721_000, null], CLIENT);

    const { name, args } = decodeInvocation(built);
    expect(name).toBe('set_milestone_due');
    expect((args[0] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvU32(5).toXDR('base64'),
    );
    expect((args[1] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvVec([
        xdr.ScVal.scvU64(BigInt(1_772_721_000)),
        xdr.ScVal.scvU64(0n),
      ]).toXDR('base64'),
    );
  });

  it('builds reclaim_overdue with u32 id and milestone index', async () => {
    const built = await buildReclaimOverdueTx(5, 2, CLIENT);

    const { name, args } = decodeInvocation(built);
    expect(name).toBe('reclaim_overdue');
    expect((args[0] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvU32(5).toXDR('base64'),
    );
    expect((args[1] as xdr.ScVal).toXDR('base64')).toBe(
      xdr.ScVal.scvU32(2).toXDR('base64'),
    );
  });
});

describe('getMilestoneStatus', () => {
  const mockSimulateRead = vi.mocked(simulateRead);

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it.each(['Pending', 'Submitted', 'Released'] as const)(
    'decodes the %s milestone status',
    async (variant) => {
      mockSimulateRead.mockResolvedValue(
        nativeToScVal([variant]) as xdr.ScVal
      );
      await expect(getMilestoneStatus(1, 0)).resolves.toBe(variant);
      expect(mockSimulateRead).toHaveBeenCalledWith('get_milestone_status', [
        expect.any(xdr.ScVal),
        expect.any(xdr.ScVal),
      ]);
    }
  );

  it('throws on an unknown status variant', async () => {
    mockSimulateRead.mockResolvedValue(
      nativeToScVal(['UnknownVariant']) as xdr.ScVal
    );
    await expect(getMilestoneStatus(1, 0)).rejects.toThrow('Unknown milestone status');
  });
});

describe('getReviewWindow', () => {
  const mockSimulateRead = vi.mocked(simulateRead);

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it('returns the window as a number when the contract returns a bigint', async () => {
    mockSimulateRead.mockResolvedValue(nativeToScVal(300n) as xdr.ScVal);
    await expect(getReviewWindow(1)).resolves.toBe(300);
    expect(mockSimulateRead).toHaveBeenCalledWith('get_review_window', [
      expect.any(xdr.ScVal),
    ]);
  });

  it('returns 0 for a zero window', async () => {
    mockSimulateRead.mockResolvedValue(nativeToScVal(0n) as xdr.ScVal);
    await expect(getReviewWindow(1)).resolves.toBe(0);
  });
});

describe('decodeEscrowSummary', () => {
  const validRaw = {
    id: 7n,
    client: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV',
    token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    total_amount: 100_000_000n,
    funded_amount: 50_000_000n,
    released_amount: 10_000_000n,
    status: ['Funded'],
  };

  it('decodes a valid summary with numeric id (bigint)', () => {
    const s = decodeEscrowSummary(validRaw, 0);
    expect(s.id).toBe(7);
    expect(s.status).toBe('Funded');
    expect(s.totalAmount).toBe(100_000_000n);
    expect(s.fundedAmount).toBe(50_000_000n);
    expect(s.releasedAmount).toBe(10_000_000n);
    expect(s.client).toBe(validRaw.client);
  });

  it('accepts a plain-number id', () => {
    const s = decodeEscrowSummary({ ...validRaw, id: 7 }, 0);
    expect(s.id).toBe(7);
  });

  it('rejects a missing required field', () => {
    const { total_amount: _, ...withoutAmount } = validRaw;
    expect(() => decodeEscrowSummary(withoutAmount, 0)).toThrow(EscrowDecodeError);
  });

  it('rejects an invalid status', () => {
    expect(() => decodeEscrowSummary({ ...validRaw, status: ['Unknown'] }, 0)).toThrow(EscrowDecodeError);
  });

  it('rejects a non-object value', () => {
    expect(() => decodeEscrowSummary('string', 0)).toThrow(EscrowDecodeError);
  });

  it('rejects an invalid id type', () => {
    expect(() => decodeEscrowSummary({ ...validRaw, id: 'bad' }, 0)).toThrow(EscrowDecodeError);
  });
});

describe('listPartyEscrowIds', () => {
  const mockSimulateRead = vi.mocked(simulateRead);
  const ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it('calls get_client_escrows with address, start and limit as u32', async () => {
    mockSimulateRead.mockResolvedValue(
      xdr.ScVal.scvVec([nativeToScVal(1, { type: 'u32' }), nativeToScVal(2, { type: 'u32' })]),
    );

    const ids = await listPartyEscrowIds(ADDRESS, 'client', 0, 10);

    expect(ids).toEqual([1, 2]);
    const [method, args] = mockSimulateRead.mock.calls[0];
    expect(method).toBe('get_client_escrows');
    expect(args).toHaveLength(3);
    // second arg: start=0
    expect((args[1] as xdr.ScVal).toXDR('base64')).toBe(nativeToScVal(0, { type: 'u32' }).toXDR('base64'));
    // third arg: limit=10
    expect((args[2] as xdr.ScVal).toXDR('base64')).toBe(nativeToScVal(10, { type: 'u32' }).toXDR('base64'));
  });

  it('calls get_freelancer_escrows for the freelancer role', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVec([]));
    await listPartyEscrowIds(ADDRESS, 'freelancer', 5, 20);
    expect(mockSimulateRead.mock.calls[0][0]).toBe('get_freelancer_escrows');
  });

  it('returns empty array for a void return value', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVoid());
    await expect(listPartyEscrowIds(ADDRESS, 'client')).resolves.toEqual([]);
  });

  it('propagates RPC errors with the shared message parser', async () => {
    mockSimulateRead.mockRejectedValue(new Error('HostError: Error(Contract, #5)'));
    await expect(listPartyEscrowIds(ADDRESS, 'client')).rejects.toThrow(escrowErrorMessage(5)!);
  });
});

describe('getEscrowSummaries', () => {
  const mockSimulateRead = vi.mocked(simulateRead);

  function makeSummaryScVal(id: number): xdr.ScVal {
    const entry = (key: string, val: xdr.ScVal) =>
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
    const { Address } = require('@stellar/stellar-sdk');
    const addr = (a: string) => Address.fromString(a).toScVal();
    const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
    const ADDR = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
    return xdr.ScVal.scvMap([
      entry('client', addr(ADDR)),
      entry('freelancer', addr(ADDR)),
      entry('funded_amount', i128(50_000_000n)),
      entry('id', nativeToScVal(id, { type: 'u32' })),
      entry('released_amount', i128(0n)),
      entry('status', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Created')])),
      entry('token', addr('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC')),
      entry('total_amount', i128(100_000_000n)),
    ]);
  }

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it('returns empty array for no ids', async () => {
    await expect(getEscrowSummaries([])).resolves.toEqual([]);
    expect(mockSimulateRead).not.toHaveBeenCalled();
  });

  it('issues one call when ids fit within the batch cap', async () => {
    mockSimulateRead.mockResolvedValue(
      xdr.ScVal.scvVec([makeSummaryScVal(1), makeSummaryScVal(2)]),
    );

    const results = await getEscrowSummaries([1, 2]);

    expect(results).toHaveLength(2);
    expect(results[0].id).toBe(1);
    expect(results[1].id).toBe(2);
    expect(mockSimulateRead).toHaveBeenCalledTimes(1);
    const [method] = mockSimulateRead.mock.calls[0];
    expect(method).toBe('get_escrow_summaries');
  });

  it(`chunks ids into batches of ${SUMMARY_BATCH_CAP}`, async () => {
    const ids = Array.from({ length: SUMMARY_BATCH_CAP + 3 }, (_, i) => i + 1);
    mockSimulateRead
      .mockResolvedValueOnce(
        xdr.ScVal.scvVec(ids.slice(0, SUMMARY_BATCH_CAP).map((id) => makeSummaryScVal(id))),
      )
      .mockResolvedValueOnce(
        xdr.ScVal.scvVec(ids.slice(SUMMARY_BATCH_CAP).map((id) => makeSummaryScVal(id))),
      );

    const results = await getEscrowSummaries(ids);

    expect(mockSimulateRead).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(SUMMARY_BATCH_CAP + 3);
    // ids are preserved in order
    ids.forEach((id, i) => expect(results[i].id).toBe(id));
  });

  it('throws EscrowDecodeError for a malformed summary entry', async () => {
    // Inject a summary with a missing field.
    const badSummary = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('id'), val: nativeToScVal(99, { type: 'u32' }) }),
    ]);
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVec([badSummary]));

    await expect(getEscrowSummaries([99])).rejects.toThrow(EscrowDecodeError);
  });

  it('throws when the return value is not a vector', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVoid());
    await expect(getEscrowSummaries([1])).rejects.toThrow(EscrowDecodeError);
  });
});

describe('buildSubmitEvidenceTx', () => {
  const CALLER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const HASH_HEX = 'a'.repeat(64);

  beforeEach(() => {
    installFakeSoroban(createFakeSoroban());
  });
  afterEach(() => {
    installFakeSoroban(null);
  });

  it('encodes submit_evidence(id: u64, caller: address, evidence_hash: bytes)', async () => {
    const built = await buildSubmitEvidenceTx(42, CALLER, HASH_HEX);
    const tx = TransactionBuilder.fromXDR(built.xdr, built.networkPassphrase) as Transaction;
    const op = tx.operations[0] as unknown as {
      func: { invokeContract: { functionName: { toString(): string }; args: xdr.ScVal[] } };
    };
    const invoke = op.func.invokeContract;

    expect(invoke.functionName.toString()).toBe('submit_evidence');
    expect(invoke.args[0].toXDR('base64')).toBe(nativeToScVal(42n, { type: 'u64' }).toXDR('base64'));
    expect(invoke.args[1].toXDR('base64')).toBe(
      nativeToScVal(CALLER, { type: 'address' }).toXDR('base64'),
    );
    expect(invoke.args[2].toXDR('base64')).toBe(
      nativeToScVal(hexToBytes(HASH_HEX), { type: 'bytes' }).toXDR('base64'),
    );
    expect(scValToNative(invoke.args[2])).toHaveLength(EVIDENCE_HASH_BYTES);
    // The transaction is sourced from the submitter, so they pay the fee.
    expect(tx.source).toBe(CALLER);
  });

  it('rejects a hash that is not 32 bytes instead of building a broken transaction', async () => {
    await expect(buildSubmitEvidenceTx(42, CALLER, 'abcd')).rejects.toBeInstanceOf(EvidenceError);
    await expect(buildSubmitEvidenceTx(42, CALLER, '')).rejects.toThrow(/32 bytes/);
  });

  it('rejects a non-hex hash', async () => {
    await expect(buildSubmitEvidenceTx(42, CALLER, 'z'.repeat(64))).rejects.toBeInstanceOf(
      EvidenceError,
    );
  });
});

describe('decodeEvidenceList', () => {
  const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const FREELANCER = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  const HASH_HEX = 'b'.repeat(64);

  it('decodes (address, bytes, u64) tuples into entries', () => {
    const native = [[CLIENT, hexToBytes(HASH_HEX), 1_700_000_000n]];
    expect(decodeEvidenceList(native)).toEqual([
      { submitter: CLIENT, evidenceHash: HASH_HEX, submittedAt: 1_700_000_000 },
    ]);
  });

  it('decodes several submissions in order', () => {
    const native = [
      [CLIENT, hexToBytes(HASH_HEX), 1_700_000_000n],
      [FREELANCER, hexToBytes('c'.repeat(64)), 1_700_000_500n],
    ];
    expect(decodeEvidenceList(native).map((entry) => entry.submitter)).toEqual([
      CLIENT,
      FREELANCER,
    ]);
  });

  it('accepts a bare tuple as a single submission', () => {
    expect(decodeEvidenceList([CLIENT, hexToBytes(HASH_HEX), 10n])).toHaveLength(1);
  });

  it('returns an empty list when nothing was submitted', () => {
    expect(decodeEvidenceList([])).toEqual([]);
    expect(decodeEvidenceList(null)).toEqual([]);
  });

  it('rejects entries with a missing field', () => {
    expect(() => decodeEvidenceList([[CLIENT, hexToBytes(HASH_HEX)]])).toThrow(EscrowDecodeError);
  });

  it('rejects a non-address submitter', () => {
    expect(() => decodeEvidenceList([[42, hexToBytes(HASH_HEX), 1n]])).toThrow(EscrowDecodeError);
  });

  it('rejects a hash that is not 32 bytes', () => {
    expect(() => decodeEvidenceList([[CLIENT, new Uint8Array(4), 1n]])).toThrow(EscrowDecodeError);
  });

  it('rejects a non-numeric timestamp', () => {
    expect(() => decodeEvidenceList([[CLIENT, hexToBytes(HASH_HEX), 'soon']])).toThrow(
      EscrowDecodeError,
    );
  });

  it('rejects a value that is not a vector', () => {
    expect(() => decodeEvidenceList('nope')).toThrow(EscrowDecodeError);
  });
});

describe('getEvidence', () => {
  const mockSimulateRead = vi.mocked(simulateRead);
  const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const HASH_HEX = 'd'.repeat(64);

  beforeEach(() => {
    mockSimulateRead.mockReset();
  });

  it('reads get_evidence(id) and decodes the submissions', async () => {
    mockSimulateRead.mockResolvedValue(
      xdr.ScVal.scvVec([
        xdr.ScVal.scvVec([
          nativeToScVal(CLIENT, { type: 'address' }),
          nativeToScVal(hexToBytes(HASH_HEX), { type: 'bytes' }),
          nativeToScVal(1_700_000_000n, { type: 'u64' }),
        ]),
      ]),
    );

    const entries = await getEvidence(42);

    expect(mockSimulateRead).toHaveBeenCalledTimes(1);
    const [method, args] = mockSimulateRead.mock.calls[0];
    expect(method).toBe('get_evidence');
    expect(args).toHaveLength(1);
    expect((args[0] as xdr.ScVal).toXDR('base64')).toBe(xdr.ScVal.scvU64(42n).toXDR('base64'));
    expect(entries).toEqual([
      { submitter: CLIENT, evidenceHash: HASH_HEX, submittedAt: 1_700_000_000 },
    ]);
  });

  it('returns an empty list when the dispute has no evidence', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVec([]));
    await expect(getEvidence(7)).resolves.toEqual([]);
  });

  it('throws EscrowDecodeError for a malformed submission', async () => {
    mockSimulateRead.mockResolvedValue(xdr.ScVal.scvVec([xdr.ScVal.scvVec([])]));
    await expect(getEvidence(7)).rejects.toThrow(EscrowDecodeError);
  });

  it('maps contract errors (e.g. a paused contract) to readable messages', async () => {
    mockSimulateRead.mockRejectedValue(new Error('Error(Contract, #4)'));
    await expect(getEvidence(7)).rejects.toThrow(escrowErrorMessage(4) as string);
  });
});
