'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  getMilestoneStatus,
  getReviewWindow,
  buildSubmitMilestoneTx,
  buildClaimMilestoneTx,
  type MilestoneStatus,
  type OnChainEscrow,
} from '@/lib/stellar/escrow';
import { simulateSignSubmit, type TxStatus } from '@/lib/stellar/submit';
import { isTransactionCancelled } from '@/lib/stellar/transaction';
import { parseContractError } from '@/lib/stellar/errors';
import { claimableAt } from '@/components/milestones/milestoneState';

export interface MilestoneReviewState {
  status: MilestoneStatus;
  /** Unix ms when the milestone was submitted; null if not yet submitted. */
  submittedAt: number | null;
  /** Review window in seconds from the contract. */
  reviewWindowSecs: number;
}

export interface OnChainMilestoneReviewProps {
  escrow: OnChainEscrow;
  milestoneIndex: number;
  address: string;
  isBusy: boolean;
  onSuccess: () => void;
  /** Polite status region id for aria-describedby on action buttons. */
  statusRegionId?: string;
}

function useNow(refreshMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  return now;
}

export function OnChainMilestoneReview({
  escrow,
  milestoneIndex,
  address,
  isBusy,
  onSuccess,
  statusRegionId,
}: OnChainMilestoneReviewProps) {
  const [reviewState, setReviewState] = useState<MilestoneReviewState | null>(null);
  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const now = useNow();

  const isFreelancer =
    address.toLowerCase() === escrow.freelancer.toLowerCase();
  const isClient =
    address.toLowerCase() === escrow.client.toLowerCase();

  const loadStatus = useCallback(async () => {
    try {
      const [status, windowSecs] = await Promise.all([
        getMilestoneStatus(escrow.id, milestoneIndex),
        getReviewWindow(escrow.id),
      ]);
      setReviewState((prev) => ({
        status,
        reviewWindowSecs: windowSecs,
        // Treat submittedAt as the moment we first observed the Submitted status.
        // Subtract a small buffer so a 0-second window is immediately claimable.
        submittedAt:
          status === 'Submitted'
            ? (prev?.submittedAt ?? Date.now() - 1000)
            : null,
      }));
    } catch {
      // Non-fatal: fall back gracefully; on-chain read errors don't block the UI
    }
  }, [escrow.id, milestoneIndex]);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const runTx = useCallback(
    async (buildFn: () => Promise<{ xdr: string; networkPassphrase: string }>) => {
      setTxStatus('idle');
      setTxError(null);
      try {
        const { xdr } = await buildFn();
        await simulateSignSubmit(xdr, address, (s) => setTxStatus(s));
        setTxStatus('confirmed');
        await loadStatus();
        onSuccess();
      } catch (err) {
        if (isTransactionCancelled(err)) {
          setTxStatus('idle');
          return;
        }
        setTxStatus('error');
        setTxError(parseContractError(err));
      }
    },
    [address, loadStatus, onSuccess],
  );

  const handleSubmit = () =>
    runTx(() => buildSubmitMilestoneTx(escrow.id, milestoneIndex, address));

  const handleClaim = () =>
    runTx(() => buildClaimMilestoneTx(escrow.id, milestoneIndex, address));

  if (!reviewState) return null;

  const { status, submittedAt, reviewWindowSecs } = reviewState;
  const isFunded = escrow.status === 'Funded';
  const busy = isBusy || txStatus === 'simulating' || txStatus === 'awaiting_signature' || txStatus === 'submitting';

  // ── Freelancer: Submit on Pending milestones ──────────────────────────────
  if (isFreelancer && isFunded && status === 'Pending') {
    return (
      <div className="milestone-review-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleSubmit}
          disabled={busy}
          aria-describedby={statusRegionId}
          aria-label={`Submit milestone ${milestoneIndex + 1} for review`}
        >
          {txStatus === 'simulating' || txStatus === 'awaiting_signature' || txStatus === 'submitting'
            ? 'Submitting…'
            : 'Submit'}
        </button>
        {txStatus === 'error' && txError && (
          <p role="alert" className="small alert alert-error">{txError}</p>
        )}
      </div>
    );
  }

  // ── Freelancer: Countdown or Claim on Submitted milestones ────────────────
  if (isFreelancer && isFunded && status === 'Submitted') {
    const claimTs = submittedAt !== null ? claimableAt(submittedAt, reviewWindowSecs) : null;
    const canClaimNow = claimTs !== null && now >= claimTs;

    if (!canClaimNow && claimTs !== null) {
      const secsLeft = Math.ceil((claimTs - now) / 1000);
      const hh = Math.floor(secsLeft / 3600);
      const mm = Math.floor((secsLeft % 3600) / 60);
      const ss = secsLeft % 60;
      const countdown =
        hh > 0
          ? `${hh}h ${mm}m ${ss}s`
          : mm > 0
            ? `${mm}m ${ss}s`
            : `${ss}s`;
      return (
        <div className="milestone-review-actions">
          <p
            className="small muted"
            aria-live="polite"
            aria-label={`Claim available in ${countdown}`}
          >
            Claim in {countdown}
          </p>
        </div>
      );
    }

    return (
      <div className="milestone-review-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={handleClaim}
          disabled={busy}
          aria-describedby={statusRegionId}
          aria-label={`Claim milestone ${milestoneIndex + 1}`}
        >
          {txStatus === 'simulating' || txStatus === 'awaiting_signature' || txStatus === 'submitting'
            ? 'Claiming…'
            : 'Claim'}
        </button>
        {txStatus === 'error' && txError && (
          <p role="alert" className="small alert alert-error">{txError}</p>
        )}
      </div>
    );
  }

  // ── Client: Release on Submitted milestones ───────────────────────────────
  // (Handled by the parent's existing Release button; nothing extra here.)
  if (isClient && status === 'Submitted') return null;

  return null;
}
