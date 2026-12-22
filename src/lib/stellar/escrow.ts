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
  try {
    const retval = await simulateRead('get_contract', [
      nativeToScVal(id, { type: 'u32' }),
    ]);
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
    nativeToScVal(id, { type: 'u32' }),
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
    nativeToScVal(id, { type: 'u32' }),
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
    nativeToScVal(id, { type: 'u32' })
  );
  return buildTx(sourceAddress, op);
}

// ── Utilities ───────────────────────────────────────────────────────────────

/** Format stroops (bigint) as 7-decimal XLM string. No Number() on stroop values. */
export function formatStroops(stroops: bigint): string {
  const formatted = formatStroopsTrimmed(stroops);
  return formatted.includes('.') ? formatted : `${formatted}.0`;
}
