import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { getRpcServer, NETWORK_PASSPHRASE, simulateRead } from './rpc';
import { site } from '../site';
import { formatStroopsTrimmed } from './stroops';
import { stellarConfig } from './config';
import { parseContractError } from './errors';
import {
  formatTtlDays,
  isStorageTtlLow,
  ledgersToDays,
  remainingTtlLedgers,
  STORAGE_TTL_WARNING_LEDGERS,
} from './ttl';

/**
 * Validity window (seconds) for transactions built by this module.
 * A signed transaction expires this long after it is built, so a stale
 * signature cannot be submitted indefinitely. Matches the 180 s bound
 * used by createContract/escrow.ts.
 */
export const TX_TIMEOUT_SECONDS = 180;

// ── Contract error codes ────────────────────────────────────────────────────

export { CONTRACT_ERRORS, extractContractErrorCode } from './errors';

// ── On-chain types ──────────────────────────────────────────────────────────

export type ContractStatus =
  | 'Created'
  | 'Funded'
  | 'Completed'
  | 'Cancelled'
  | 'Disputed'
  | 'Resolved';

export type OnChainMilestone = {
  title: string;
  amount: bigint;    // stroops
  released: boolean;
};

export type OnChainEscrow = {
  id: number;
  client: string;        // Stellar public key
  freelancer: string;    // Stellar public key
  token: string;         // SAC contract address
  totalAmount: bigint;   // stroops
  fundedAmount: bigint;  // stroops
  releasedAmount: bigint; // stroops
  status: ContractStatus;
  milestones: OnChainMilestone[];
};

/** Lightweight summary returned by `get_escrow_summaries`. */
export type OnChainEscrowSummary = {
  id: number;
  client: string;
  freelancer: string;
  token: string;
  totalAmount: bigint;
  fundedAmount: bigint;
  releasedAmount: bigint;
  status: ContractStatus;
};

export type PartyRole = 'client' | 'freelancer';

/** Maximum number of IDs the contract accepts in one `get_escrow_summaries` call. */
export const SUMMARY_BATCH_CAP = 20;
/** Maximum IDs returned by one `get_client_escrows` / `get_freelancer_escrows` page. */
export const PARTY_INDEX_PAGE_SIZE = 50;

// ── Contract address helper ─────────────────────────────────────────────────

const CONTRACT_ADDRESS = stellarConfig.contractId;

export function getEscrowContract(): Contract {
  return new Contract(CONTRACT_ADDRESS);
}

/**
 * Encode an escrow id as the u64 ScVal the contract ABI expects.
 * Accepts a non-negative safe integer or bigint.
 */
export function escrowIdScVal(id: number | bigint): xdr.ScVal {
  if (typeof id === 'bigint') {
    if (id < 0n) throw new RangeError('escrow id must be a non-negative integer');
    return xdr.ScVal.scvU64(id);
  }
  if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) {
    return xdr.ScVal.scvU64(BigInt(id));
  }
  throw new TypeError('escrow id must be a non-negative safe integer or bigint');
}

// ── ScVal decoders ──────────────────────────────────────────────────────────

export class EscrowDecodeError extends Error {
  constructor(field: string, received: unknown) {
    const type = received === null ? 'null' : Array.isArray(received) ? 'array' : typeof received;
    super(`Unable to decode escrow field "${field}": expected a valid value, received ${type}`);
    this.name = 'EscrowDecodeError';
  }
}

const STATUS_VALUES: readonly ContractStatus[] = [
  'Created', 'Funded', 'Completed', 'Cancelled', 'Disputed', 'Resolved',
];

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Map)) {
    return value as Record<string, unknown>;
  }
  if (value instanceof Map) return Object.fromEntries(value);
  throw new EscrowDecodeError(field, value);
}

function required(record: Record<string, unknown>, key: string, parent = ''): unknown {
  const value = record[key];
  if (value === undefined || value === null) throw new EscrowDecodeError(parent ? `${parent}.${key}` : key, value);
  return value;
}

function asString(value: unknown, field: string): string {
  if (typeof value === 'string' && value.length > 0) return value;
  throw new EscrowDecodeError(field, value);
}

function asBigInt(value: unknown, field: string): bigint {
  if (typeof value === 'bigint') return value;
  throw new EscrowDecodeError(field, value);
}

function asBoolean(value: unknown, field: string): boolean {
  if (typeof value === 'boolean') return value;
  throw new EscrowDecodeError(field, value);
}

function decodeStatus(value: unknown): ContractStatus {
  // Soroban unit enums are native string vectors, for example ['Funded'].
  const variant = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (typeof variant === 'string' && STATUS_VALUES.includes(variant as ContractStatus)) {
    return variant as ContractStatus;
  }
  throw new EscrowDecodeError('status', value);
}

function decodeMilestone(value: unknown, index: number): OnChainMilestone {
  const field = `milestones[${index}]`;
  const milestone = asRecord(value, field);
  return {
    title: asString(required(milestone, 'title', field), `${field}.title`),
    amount: asBigInt(required(milestone, 'amount', field), `${field}.amount`),
    released: asBoolean(required(milestone, 'released', field), `${field}.released`),
  };
}

export function decodeEscrow(raw: xdr.ScVal, id: number): OnChainEscrow {
  let native: unknown;
  try {
    native = scValToNative(raw);
  } catch {
    throw new EscrowDecodeError('escrow', raw);
  }
  const escrow = asRecord(native, 'escrow');
  const milestonesValue = required(escrow, 'milestones');
  if (!Array.isArray(milestonesValue)) throw new EscrowDecodeError('milestones', milestonesValue);

  return {
    id,
    client: asString(required(escrow, 'client'), 'client'),
    freelancer: asString(required(escrow, 'freelancer'), 'freelancer'),
    token: asString(required(escrow, 'token'), 'token'),
    totalAmount: asBigInt(required(escrow, 'total_amount'), 'total_amount'),
    fundedAmount: asBigInt(required(escrow, 'funded_amount'), 'funded_amount'),
    releasedAmount: asBigInt(required(escrow, 'released_amount'), 'released_amount'),
    status: decodeStatus(required(escrow, 'status')),
    milestones: milestonesValue.map(decodeMilestone),
  };
}

// ── Read helper ─────────────────────────────────────────────────────────────

export async function getContract(id: number): Promise<OnChainEscrow> {
  const idScVal = escrowIdScVal(id);
  try {
    const retval = await simulateRead('get_contract', [idScVal]);
    return decodeEscrow(retval, id);
  } catch (err) {
    if (err instanceof EscrowDecodeError) throw err;
    throw new Error(parseContractError(err));
  }
}

// ── Due-date reads ──────────────────────────────────────────────────────────

/**
 * Read one milestone's deadline (`get_milestone_due`) in unix seconds.
 * Returns `null` when the contract reports no deadline for the index.
 */
export async function getMilestoneDue(
  id: number,
  index: number
): Promise<number | null> {
  try {
    const retval = await simulateRead('get_milestone_due', [
      nativeToScVal(id, { type: 'u32' }),
      nativeToScVal(index, { type: 'u32' }),
    ]);
    const native = scValToNative(retval);
    if (native === null || native === undefined) return null;
    if (typeof native === 'bigint') return Number(native);
    if (typeof native === 'number' && Number.isFinite(native)) return native;
    throw new EscrowDecodeError(`milestones[${index}].due`, native);
  } catch (err) {
    if (err instanceof EscrowDecodeError) throw err;
    throw new Error(parseContractError(err));
  }
}

/**
 * Read every milestone deadline for a contract.
 *
 * A deadline read that fails (transient RPC error or a decode hiccup) yields
 * `null` for that index instead of failing the whole load — the milestone
 * simply renders without a due chip until the next refresh.
 */
export async function getMilestoneDues(
  id: number,
  count: number
): Promise<(number | null)[]> {
  return Promise.all(
    Array.from({ length: count }, (_, index) =>
      getMilestoneDue(id, index).catch(() => null),
    ),
  );
}

// ── Party index + summary reads ──────────────────────────────────────────────

/**
 * Decode one entry from the `get_escrow_summaries` vector.
 *
 * The contract returns a compact struct without milestones.
 */
export function decodeEscrowSummary(raw: unknown, index: number): OnChainEscrowSummary {
  const field = `summaries[${index}]`;
  const rec = asRecord(raw, field);

  // The id may come back as a u32 bigint — coerce to number.
  const rawId = required(rec, 'id', field);
  const id: number =
    typeof rawId === 'bigint' ? Number(rawId) :
    typeof rawId === 'number' ? rawId :
    (() => { throw new EscrowDecodeError(`${field}.id`, rawId); })();

  return {
    id,
    client: asString(required(rec, 'client', field), `${field}.client`),
    freelancer: asString(required(rec, 'freelancer', field), `${field}.freelancer`),
    token: asString(required(rec, 'token', field), `${field}.token`),
    totalAmount: asBigInt(required(rec, 'total_amount', field), `${field}.total_amount`),
    fundedAmount: asBigInt(required(rec, 'funded_amount', field), `${field}.funded_amount`),
    releasedAmount: asBigInt(required(rec, 'released_amount', field), `${field}.released_amount`),
    status: decodeStatus(required(rec, 'status', field)),
  };
}

/**
 * Fetch a page of escrow IDs from the party index.
 *
 * Uses `get_client_escrows` or `get_freelancer_escrows` depending on `role`.
 * Returns an empty array when the contract returns void or an empty vector.
 */
export async function listPartyEscrowIds(
  address: string,
  role: PartyRole,
  start: number = 0,
  limit: number = PARTY_INDEX_PAGE_SIZE,
): Promise<number[]> {
  const method = role === 'client' ? 'get_client_escrows' : 'get_freelancer_escrows';
  try {
    const { Address } = await import('@stellar/stellar-sdk');
    const retval = await simulateRead(method, [
      Address.fromString(address).toScVal(),
      nativeToScVal(start, { type: 'u32' }),
      nativeToScVal(limit, { type: 'u32' }),
    ]);
    const native = scValToNative(retval);
    if (native === null || native === undefined) return [];
    if (!Array.isArray(native)) return [];
    return native.map((v, i) => {
      if (typeof v === 'bigint') return Number(v);
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      throw new EscrowDecodeError(`ids[${i}]`, v);
    });
  } catch (err) {
    if (err instanceof EscrowDecodeError) throw err;
    throw new Error(parseContractError(err));
  }
}

/**
 * Fetch compact summaries for a list of escrow IDs.
 *
 * The contract caps `get_escrow_summaries` at {@link SUMMARY_BATCH_CAP} IDs
 * per call. This function automatically chunks the input and joins the results.
 */
export async function getEscrowSummaries(
  ids: number[],
): Promise<OnChainEscrowSummary[]> {
  if (ids.length === 0) return [];

  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += SUMMARY_BATCH_CAP) {
    chunks.push(ids.slice(i, i + SUMMARY_BATCH_CAP));
  }


  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const retval = await simulateRead('get_escrow_summaries', [
        xdr.ScVal.scvVec(chunk.map((id) => nativeToScVal(id, { type: 'u32' }))),
      ]);
      const native = scValToNative(retval);
      if (!Array.isArray(native)) throw new EscrowDecodeError('summaries', native);
      return native.map((item, i) => decodeEscrowSummary(item, i));
    }),
  );

  return results.flat();
}

// ── TX builders ─────────────────────────────────────────────────────────────
export type BuiltTx = {
  xdr: string;
  networkPassphrase: string;
};

async function buildTx(
  sourceAddress: string,
  ...operations: xdr.Operation[]
): Promise<BuiltTx> {
  const server = getRpcServer();
  const account = await server.getAccount(sourceAddress);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  for (const op of operations) {
    tx.addOperation(op);
  }
  const built = tx.setTimeout(TX_TIMEOUT_SECONDS).build();
  return { xdr: built.toXDR(), networkPassphrase: NETWORK_PASSPHRASE };
}

export async function buildDepositTx(
  id: number,
  amountStroops: bigint,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'deposit_funds',
    escrowIdScVal(id),
    nativeToScVal(amountStroops, { type: 'i128' })
  );
  return buildTx(sourceAddress, op);
}

export async function buildReleaseTx(
  id: number,
  milestoneIndex: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'release_milestone',
    escrowIdScVal(id),
    nativeToScVal(milestoneIndex, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

/**
 * Build `set_milestone_due`: the contract takes the full deadline vector at
 * once, so the editor is all-or-nothing. A `null` entry encodes as `0`,
 * which the contract treats as "no deadline" for that index.
 */
export async function buildSetMilestoneDueTx(
  id: number,
  dueDatesSeconds: (number | null)[],
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const dates = xdr.ScVal.scvVec(
    dueDatesSeconds.map((due) =>
      nativeToScVal(BigInt(due ?? 0), { type: 'u64' }),
    ),
  );
  const op = contract.call(
    'set_milestone_due',
    nativeToScVal(id, { type: 'u32' }),
    dates,
  );
  return buildTx(sourceAddress, op);
}

/** Build `reclaim_overdue`: the client claws back one overdue milestone. */
export async function buildReclaimOverdueTx(
  id: number,
  milestoneIndex: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'reclaim_overdue',
    nativeToScVal(id, { type: 'u32' }),
    nativeToScVal(milestoneIndex, { type: 'u32' }),
  );
  return buildTx(sourceAddress, op);
}

export async function buildCancelTx(
  id: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'cancel_contract',
    escrowIdScVal(id)
  );
  return buildTx(sourceAddress, op);
}

export async function buildIssueReputationTx(
  id: number,
  rating: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'issue_reputation',
    nativeToScVal(id, { type: 'u64' }),
    nativeToScVal(rating, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

export async function buildRateClientTx(
  id: number,
  rating: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'rate_client',
    nativeToScVal(id, { type: 'u64' }),
    nativeToScVal(rating, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

export async function buildOpenDisputeTx(
  id: number,
  caller: string,
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'open_dispute',
    nativeToScVal(BigInt(id), { type: 'u64' }),
    nativeToScVal(caller, { type: 'address' }),
  );
  return buildTx(caller, op);
}

export async function buildResolveDisputeTx(
  caller: string,
  id: number,
  freelancerBps: number,
  bondToOpener: boolean,
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'resolve_dispute',
    nativeToScVal(caller, { type: 'address' }),
    nativeToScVal(BigInt(id), { type: 'u64' }),
    nativeToScVal(freelancerBps, { type: 'u32' }),
    nativeToScVal(bondToOpener, { type: 'bool' }),
  );
  return buildTx(caller, op);
}

export async function buildSubmitMilestoneTx(
  id: number,
  milestoneIndex: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'submit_milestone',
    nativeToScVal(id, { type: 'u32' }),
    nativeToScVal(milestoneIndex, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

export async function buildClaimMilestoneTx(
  id: number,
  milestoneIndex: number,
  sourceAddress: string
): Promise<BuiltTx> {
  const contract = getEscrowContract();
  const op = contract.call(
    'claim_milestone',
    nativeToScVal(id, { type: 'u32' }),
    nativeToScVal(milestoneIndex, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

export type MilestoneStatus = 'Pending' | 'Submitted' | 'Released';

export async function getMilestoneStatus(
  id: number,
  milestoneIndex: number
): Promise<MilestoneStatus> {
  const retval = await simulateRead('get_milestone_status', [
    nativeToScVal(id, { type: 'u32' }),
    nativeToScVal(milestoneIndex, { type: 'u32' }),
  ]);
  const native = scValToNative(retval);
  const variant = Array.isArray(native) && native.length === 1 ? native[0] : native;
  if (variant === 'Pending' || variant === 'Submitted' || variant === 'Released') {
    return variant;
  }
  throw new Error(`Unknown milestone status: ${String(variant)}`);
}

export async function getReviewWindow(id: number): Promise<number> {
  const retval = await simulateRead('get_review_window', [
    nativeToScVal(id, { type: 'u32' }),
  ]);
  const native = scValToNative(retval);
  if (typeof native === 'bigint') return Number(native);
  if (typeof native === 'number') return native;
  throw new Error(`Unexpected review window type: ${typeof native}`);
}

export type OnChainChangeOrder = {
  proposer: string;
  amounts: bigint[];
};

function unwrapOption(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 1) return value[0];
  return value;
}

/** Read the pending full-length change order, or null when none is pending. */
export async function getChangeOrder(id: number): Promise<OnChainChangeOrder | null> {
  const retval = await simulateRead('get_change_order', [escrowIdScVal(id)]);
  const native = unwrapOption(scValToNative(retval));
  if (native === null || native === undefined) return null;
  const record = asRecord(native, 'change_order');
  const proposer = required(record, 'proposer', 'change_order');
  const amounts = required(record, 'amounts', 'change_order');
  if (typeof proposer !== 'string' || !Array.isArray(amounts)) {
    throw new EscrowDecodeError('change_order', native);
  }
  return {
    proposer,
    amounts: amounts.map((value, index) => asBigInt(value, `change_order.amounts[${index}]`)),
  };
}

function amountVector(amounts: readonly bigint[]): xdr.ScVal {
  return xdr.ScVal.scvVec(amounts.map((amount) => nativeToScVal(amount, { type: 'i128' })));
}

export async function buildProposeChangeOrderTx(
  id: number,
  amounts: readonly bigint[],
  sourceAddress: string,
): Promise<BuiltTx> {
  const op = getEscrowContract().call(
    'propose_change_order',
    escrowIdScVal(id),
    amountVector(amounts),
  );
  return buildTx(sourceAddress, op);
}

export async function buildAcceptChangeOrderTx(id: number, sourceAddress: string): Promise<BuiltTx> {
  const op = getEscrowContract().call('accept_change_order', escrowIdScVal(id));
  return buildTx(sourceAddress, op);
}

export async function buildRejectChangeOrderTx(id: number, sourceAddress: string): Promise<BuiltTx> {
  const op = getEscrowContract().call('reject_change_order', escrowIdScVal(id));
  return buildTx(sourceAddress, op);
}

// ── Mutual settlement negotiation ───────────────────────────────────────────

/** Pending two-party settlement proposal returned by `get_settlement`. */
export type SettlementProposal = {
  proposer: string;
  freelancerAmount: bigint; // stroops (i128)
  createdAt: number;        // unix seconds (u64)
};

/** Contract validity window (seconds) for a pending settlement proposal (7 days). */
export const SETTLEMENT_VALID_SECS = 7 * 86_400;

/** Decode `Option<SettlementProposal>` returned by `get_settlement`. */
export function decodeSettlement(raw: xdr.ScVal): SettlementProposal | null {
  let native: unknown;
  try {
    native = unwrapOption(scValToNative(raw));
  } catch {
    throw new EscrowDecodeError('settlement', raw);
  }
  if (native === null || native === undefined) return null;

  const record = asRecord(native, 'settlement');
  const proposer = asString(required(record, 'proposer', 'settlement'), 'settlement.proposer');
  const freelancerAmount = asBigInt(
    required(record, 'freelancer_amount', 'settlement'),
    'settlement.freelancer_amount',
  );
  if (freelancerAmount < 0n) {
    throw new EscrowDecodeError('settlement.freelancer_amount', freelancerAmount);
  }

  const rawCreatedAt = required(record, 'created_at', 'settlement');
  let createdAt: number;
  if (typeof rawCreatedAt === 'bigint') {
    if (rawCreatedAt < 0n || rawCreatedAt > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new EscrowDecodeError('settlement.created_at', rawCreatedAt);
    }
    createdAt = Number(rawCreatedAt);
  } else if (
    typeof rawCreatedAt === 'number' &&
    Number.isSafeInteger(rawCreatedAt) &&
    rawCreatedAt >= 0
  ) {
    createdAt = rawCreatedAt;
  } else {
    throw new EscrowDecodeError('settlement.created_at', rawCreatedAt);
  }

  return {
    proposer,
    freelancerAmount,
    createdAt,
  };
}

/** Read the pending settlement proposal for an escrow, or `null` when none exists. */
export async function getSettlement(id: number): Promise<SettlementProposal | null> {
  const idScVal = escrowIdScVal(id);
  try {
    const retval = await simulateRead('get_settlement', [idScVal]);
    return decodeSettlement(retval);
  } catch (err) {
    if (err instanceof EscrowDecodeError) throw err;
    throw new Error(parseContractError(err));
  }
}

/** Build `propose_settlement(id: u64, proposer: Address, freelancer_amount: i128)`. */
export async function buildProposeSettlementTx(
  id: number,
  proposer: string,
  freelancerAmount: bigint,
): Promise<BuiltTx> {
  if (freelancerAmount < 0n) {
    throw new RangeError('freelancerAmount must be non-negative');
  }
  const op = getEscrowContract().call(
    'propose_settlement',
    escrowIdScVal(id),
    nativeToScVal(proposer, { type: 'address' }),
    nativeToScVal(freelancerAmount, { type: 'i128' }),
  );
  return buildTx(proposer, op);
}

/**
 * Build `accept_settlement(id: u64, acceptor: Address, freelancer_amount: i128)`.
 * Echoes the exact proposed `freelancerAmount` so a changed offer cannot be
 * accepted by mistake.
 */
export async function buildAcceptSettlementTx(
  id: number,
  acceptor: string,
  freelancerAmount: bigint,
): Promise<BuiltTx> {
  if (freelancerAmount < 0n) {
    throw new RangeError('freelancerAmount must be non-negative');
  }
  const op = getEscrowContract().call(
    'accept_settlement',
    escrowIdScVal(id),
    nativeToScVal(acceptor, { type: 'address' }),
    nativeToScVal(freelancerAmount, { type: 'i128' }),
  );
  return buildTx(acceptor, op);
}

/** Build `withdraw_settlement(id: u64, proposer: Address)`. */
export async function buildWithdrawSettlementTx(
  id: number,
  proposer: string,
): Promise<BuiltTx> {
  const op = getEscrowContract().call(
    'withdraw_settlement',
    escrowIdScVal(id),
    nativeToScVal(proposer, { type: 'address' }),
  );
  return buildTx(proposer, op);
}

// ── Storage TTL checks ──────────────────────────────────────────────────────

/** Escrow storage variants: `ContractV` (current) and legacy `Contract`. */
export type EscrowStorageKeyVersion = 'current' | 'legacy';

export type EscrowStorageTtl =
  | {
      state: 'ok';
      key: EscrowStorageKeyVersion;
      liveUntilLedgerSeq?: number;
      latestLedger?: number;
      remainingLedgers?: number;
      remainingDays?: number;
    }
  | {
      state: 'warning';
      key: EscrowStorageKeyVersion;
      liveUntilLedgerSeq: number;
      latestLedger: number;
      remainingLedgers: number;
      remainingDays: number;
      detail: string;
    }
  | { state: 'archived'; detail: string }
  | { state: 'unavailable'; detail: string };

interface LedgerEntryJson {
  key?: string;
  xdr?: string;
  lastModifiedLedgerSeq?: number;
  liveUntilLedgerSeq?: number;
}

interface GetLedgerEntriesResult {
  entries?: LedgerEntryJson[];
  latestLedger?: number;
}

interface JsonRpcResponse<T> {
  result?: T;
  error?: { code: number; message: string };
}

/**
 * Build the persistent ledger key for an escrow entry.
 *
 * Escrows live under `DataKey::ContractV(id)` as a `StoredEscrow` envelope;
 * older entries under the legacy `DataKey::Contract(id)` key are still read
 * until the first mutation migrates them. The SDK is imported lazily so
 * modules that only need TTL checks do not pull it into their initial bundle.
 */
export async function escrowStorageLedgerKey(
  id: number,
  version: EscrowStorageKeyVersion = 'current',
): Promise<string> {
  const { Address, nativeToScVal, xdr } = await import('@stellar/stellar-sdk');
  const variant = version === 'current' ? 'ContractV' : 'Contract';
  const key = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol(variant),
    nativeToScVal(BigInt(id), { type: 'u64' }),
  ]);
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(CONTRACT_ADDRESS).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  ).toXDR('base64');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  timeoutMs = 5000,
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Read the persistent ledger entry for an escrow and report its remaining TTL.
 *
 * Current `ContractV` entries take precedence; if none is returned, the legacy
 * `Contract` entry is used. An empty result means the entry is archived or
 * missing. A TTL below `STORAGE_TTL_WARNING_LEDGERS` returns `warning`.
 */
export async function getEscrowStorageTtl(
  id: number,
  signal?: AbortSignal,
  rpcUrl: string = stellarConfig.rpcUrl,
): Promise<EscrowStorageTtl> {
  let keys: string[];
  try {
    keys = await Promise.all([
      escrowStorageLedgerKey(id, 'current'),
      escrowStorageLedgerKey(id, 'legacy'),
    ]);
  } catch {
    return { state: 'unavailable', detail: 'Escrow storage key could not be built' };
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(
      rpcUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'getLedgerEntries',
          params: { keys },
        }),
      },
      signal,
    );
  } catch (err) {
    return {
      state: 'unavailable',
      detail: err instanceof Error ? err.message : 'Escrow storage check failed',
    };
  }

  if (!response.ok) {
    return {
      state: 'unavailable',
      detail: `Escrow storage check failed: HTTP ${response.status}`,
    };
  }

  let payload: JsonRpcResponse<GetLedgerEntriesResult>;
  try {
    payload = (await response.json()) as JsonRpcResponse<GetLedgerEntriesResult>;
  } catch {
    return { state: 'unavailable', detail: 'Escrow storage check returned malformed JSON' };
  }

  if (payload.error) {
    return {
      state: 'unavailable',
      detail: `Escrow storage check failed: RPC error ${payload.error.code}`,
    };
  }
  if (!payload.result) {
    return { state: 'unavailable', detail: 'Escrow storage check returned no result' };
  }

  const entries = Array.isArray(payload.result.entries) ? payload.result.entries : [];
  const current = entries.find((entry) => entry.key === keys[0]) ?? entries[0];
  const legacy = entries.find((entry) => entry.key === keys[1]);
  const entry = current ?? legacy;

  if (!entry?.xdr) {
    return {
      state: 'archived',
      detail: 'Escrow storage entry is archived or missing',
    };
  }

  const key: EscrowStorageKeyVersion = entry.key === keys[1] ? 'legacy' : 'current';
  const liveUntilLedgerSeq = entry.liveUntilLedgerSeq;
  const latestLedger = payload.result.latestLedger;

  if (typeof liveUntilLedgerSeq !== 'number' || typeof latestLedger !== 'number') {
    return { state: 'ok', key };
  }

  const remainingLedgers = remainingTtlLedgers(liveUntilLedgerSeq, latestLedger);
  if (remainingLedgers <= 0) {
    return {
      state: 'archived',
      detail: 'Escrow storage entry is archived or expired',
    };
  }

  if (isStorageTtlLow(remainingLedgers)) {
    return {
      state: 'warning',
      key,
      liveUntilLedgerSeq,
      latestLedger,
      remainingLedgers,
      remainingDays: ledgersToDays(remainingLedgers),
      detail: `Escrow storage TTL: ${remainingLedgers} ledgers left (~${formatTtlDays(remainingLedgers)} days)`,
    };
  }

  return {
    state: 'ok',
    key,
    liveUntilLedgerSeq,
    latestLedger,
    remainingLedgers,
    remainingDays: ledgersToDays(remainingLedgers),
  };
}

// Re-export the shared warning threshold for callers that display it.
export { STORAGE_TTL_WARNING_LEDGERS };

// ── Utilities ───────────────────────────────────────────────────────────────

/** Format stroops (bigint) as 7-decimal XLM string. No Number() on stroop values. */
export function formatStroops(stroops: bigint): string {
  const formatted = formatStroopsTrimmed(stroops);
  return formatted.includes('.') ? formatted : `${formatted}.0`;
}
