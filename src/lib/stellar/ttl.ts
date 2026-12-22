/**
 * Soroban storage TTL helpers shared by the status page and the on-chain
 * escrow page.
 *
 * Stellar closes a ledger about every 5 seconds. An entry's
 * `liveUntilLedgerSeq` is the first ledger at which it can be archived, so the
 * number of ledgers left is `liveUntilLedgerSeq - latestLedger`.
 *
 * The warning threshold matches the escrow contract's
 * `PERSISTENT_TTL_THRESHOLD` of 17,280 ledgers, which is about one day
 * (17,280 × 5 s = 86,400 s).
 */

/** Approximate seconds between Stellar ledger closes. */
export const LEDGER_CLOSE_SECONDS = 5;

/** Warn when a persistent storage entry has fewer ledgers than this left. */
export const STORAGE_TTL_WARNING_LEDGERS = 17_280;

/** Ledgers left before the entry can be archived (never negative). */
export function remainingTtlLedgers(
  liveUntilLedgerSeq: number,
  latestLedger: number,
): number {
  if (!Number.isFinite(liveUntilLedgerSeq) || !Number.isFinite(latestLedger)) {
    return 0;
  }
  return Math.max(0, Math.floor(liveUntilLedgerSeq) - Math.floor(latestLedger));
}

/** Convert ledgers to an approximate number of days (1 ledger ≈ 5 s). */
export function ledgersToDays(ledgers: number): number {
  return (Math.max(0, ledgers) * LEDGER_CLOSE_SECONDS) / 86_400;
}

/** Format an approximate remaining-TTL duration, rounded to 0.1 days. */
export function formatTtlDays(ledgers: number): string {
  return ledgersToDays(ledgers).toFixed(1);
}

/** True when the remaining TTL is below the warning threshold. */
export function isStorageTtlLow(remainingLedgers: number): boolean {
  return remainingLedgers < STORAGE_TTL_WARNING_LEDGERS;
}

/** Detail text shown by `/status` when the contract instance TTL is low. */
export function ttlWarningDetail(remainingLedgers: number): string {
  const remaining = Math.max(0, Math.floor(remainingLedgers));
  return `instance TTL: ${remaining} ledgers left (~${formatTtlDays(remaining)} days)`;
}
