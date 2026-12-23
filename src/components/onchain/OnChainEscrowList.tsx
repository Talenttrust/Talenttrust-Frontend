'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useWallet } from '@/components/wallet/WalletProvider';
import {
  listPartyEscrowIds,
  getEscrowSummaries,
  formatStroops,
  PARTY_INDEX_PAGE_SIZE,
  type OnChainEscrowSummary,
  type PartyRole,
} from '@/lib/stellar/escrow';
import { parseContractError } from '@/lib/stellar/errors';

// ── Helpers ──────────────────────────────────────────────────────────────────

function xlm(stroops: bigint): string {
  return `${formatStroops(stroops)} XLM`;
}

const STATUS_LABEL: Record<string, string> = {
  Created: 'Created',
  Funded: 'Funded',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
  Disputed: 'Disputed',
  Resolved: 'Resolved',
};

// ── Main component ────────────────────────────────────────────────────────────

type LoadState = 'idle' | 'loading' | 'error';

interface Page {
  ids: number[];
  summaries: OnChainEscrowSummary[];
  /** Contract index position of the first item in the NEXT page (undefined when exhausted). */
  nextStart: number | undefined;
}

export default function OnChainEscrowList() {
  const { address, connect, isConnecting } = useWallet();
  const [role, setRole] = useState<PartyRole>('client');
  const [pages, setPages] = useState<Page[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const roleRef = useRef(role);
  roleRef.current = role;
  const addressRef = useRef(address);
  addressRef.current = address;
  const roleId = useId();

  // Deduplicate across pages to guard against race conditions or duplicate IDs.
  const seenIds = useRef<Set<number>>(new Set());

  const reset = useCallback(() => {
    setPages([]);
    seenIds.current = new Set();
    setError(null);
    setLoadState('idle');
  }, []);

  const loadPage = useCallback(async (start: number, currentRole: PartyRole) => {
    const addr = addressRef.current;
    if (!addr) return;

    setLoadState('loading');
    setError(null);
    try {
      const ids = await listPartyEscrowIds(addr, currentRole, start, PARTY_INDEX_PAGE_SIZE);
      const freshIds = ids.filter((id) => !seenIds.current.has(id));
      freshIds.forEach((id) => seenIds.current.add(id));

      const summaries = await getEscrowSummaries(freshIds);
      const nextStart = ids.length === PARTY_INDEX_PAGE_SIZE ? start + ids.length : undefined;

      setPages((prev) => [...prev, { ids: freshIds, summaries, nextStart }]);
      setLoadState('idle');
    } catch (err) {
      setError(parseContractError(err));
      setLoadState('error');
    }
  }, []);

  // Initial load whenever address or role changes.
  useEffect(() => {
    if (!address) return;
    reset();
    // Kick off after the state clears so loadPage reads the fresh empty pages.
    void loadPage(0, role);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, role]);

  const allSummaries = pages.flatMap((p) => p.summaries);
  const lastPage = pages[pages.length - 1];
  const nextStart = lastPage?.nextStart;
  const isBusy = loadState === 'loading' || isConnecting;

  // ── Connect-wallet gate ─────────────────────────────────────────────────

  if (!address) {
    return (
      <div className="card onchain-list-empty" style={{ textAlign: 'center' }}>
        <p className="muted">Connect your Freighter wallet to see your on-chain escrows.</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void connect()}
          disabled={isBusy}
        >
          {isConnecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      </div>
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="onchain-list stack">
      {/* Role toggle */}
      <div className="row" role="group" aria-labelledby={`${roleId}-label`}>
        <span id={`${roleId}-label`} className="small muted" style={{ alignSelf: 'center' }}>
          Viewing as:
        </span>
        {(['client', 'freelancer'] as const).map((r) => (
          <button
            key={r}
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={role === r}
            onClick={() => {
              if (role !== r) setRole(r);
            }}
          >
            {r.charAt(0).toUpperCase() + r.slice(1)}
          </button>
        ))}
      </div>

      {/* Loading skeleton on first load */}
      {loadState === 'loading' && allSummaries.length === 0 && (
        <ul className="onchain-list-rows" aria-label="Loading escrows…" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="onchain-list-row onchain-list-skeleton" aria-hidden="true" />
          ))}
        </ul>
      )}

      {/* Error */}
      {error && (
        <div role="alert" className="alert alert-error">
          {error}
        </div>
      )}

      {/* Empty state */}
      {loadState !== 'loading' && !error && allSummaries.length === 0 && (
        <p className="muted small" role="status">
          No on-chain escrows found for this wallet as {role}.
        </p>
      )}

      {/* Rows */}
      {allSummaries.length > 0 && (
        <ul className="onchain-list-rows" aria-label="On-chain escrows">
          {allSummaries.map((s) => (
            <li key={s.id} className="onchain-list-row">
              <div className="onchain-list-row-head">
                <span className="onchain-list-id mono small muted">#{s.id}</span>
                <span className={`badge badge-${s.status}`}>
                  {STATUS_LABEL[s.status] ?? s.status}
                </span>
              </div>
              <dl className="onchain-list-meta small">
                <div>
                  <dt className="muted">Total</dt>
                  <dd>{xlm(s.totalAmount)}</dd>
                </div>
                <div>
                  <dt className="muted">Funded</dt>
                  <dd>{xlm(s.fundedAmount)}</dd>
                </div>
                <div>
                  <dt className="muted">Released</dt>
                  <dd>{xlm(s.releasedAmount)}</dd>
                </div>
              </dl>
              <Link
                href={`/contracts/onchain/${s.id}`}
                className="btn btn-secondary btn-sm"
                aria-label={`View on-chain actions for escrow #${s.id}`}
              >
                View
              </Link>
            </li>
          ))}
        </ul>
      )}

      {/* Load more */}
      {nextStart !== undefined && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={isBusy}
          onClick={() => void loadPage(nextStart, role)}
          aria-label="Load more escrows"
        >
          {loadState === 'loading' ? 'Loading…' : 'Load more'}
        </button>
      )}

      {/* Inline load-more spinner */}
      {loadState === 'loading' && allSummaries.length > 0 && (
        <p className="small muted" role="status" aria-live="polite">
          Loading…
        </p>
      )}
    </div>
  );
}
