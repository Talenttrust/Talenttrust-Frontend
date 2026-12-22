'use client';

import React, { useEffect, useState, useCallback, useId, useRef } from 'react';
import { useWallet } from '@/components/wallet/WalletProvider';
import {
  getContract,
  getMilestoneDues,
  buildDepositTx,
  buildReleaseTx,
  buildSetMilestoneDueTx,
  buildReclaimOverdueTx,
  buildCancelTx,
  formatStroops,
  ContractStatus,
  OnChainEscrow,
} from '@/lib/stellar/escrow';
import {
  dueState,
  formatDueAbsolute,
  formatDueRelative,
  type MilestoneDue,
} from '@/lib/milestoneDue';
import { simulateSignSubmit, TxStatus } from '@/lib/stellar/submit';
import MilestoneDueEditor from './MilestoneDueEditor';
import { AddressBadge } from '@/components/AddressBadge';
import { isTransactionCancelled } from '@/lib/stellar/transaction';
import { parseContractError } from '@/lib/stellar/errors';
import { explorerTxUrl } from '@/lib/stellar/config';

// ── Guard logic (pure, exported for tests) ───────────────────────────────────

export type ActionGuards = {
  canFund: boolean;
  canReleaseMilestone: (index: number) => boolean;
  canCancel: boolean;
  /** The client may replace the whole deadline vector (Created or Funded). */
  canSetDue: boolean;
  /** True for an unreleased milestone whose deadline has passed. */
  canReclaimMilestone: (index: number) => boolean;
};

export function computeGuards(
  escrow: OnChainEscrow | null,
  callerAddress: string | null,
  dues: MilestoneDue[] = [],
  now: number = Date.now(),
): ActionGuards {
  if (!escrow || !callerAddress) {
    return {
      canFund: false,
      canReleaseMilestone: () => false,
      canCancel: false,
      canSetDue: false,
      canReclaimMilestone: () => false,
    };
  }
  const isClient =
    escrow.client.toLowerCase() === callerAddress.toLowerCase();
  const isCreated = escrow.status === 'Created';
  const isFunded = escrow.status === 'Funded';
  const isTerminal =
    escrow.status === 'Completed' ||
    escrow.status === 'Cancelled' ||
    escrow.status === 'Disputed' ||
    escrow.status === 'Resolved';

  const remaining = escrow.totalAmount - escrow.fundedAmount;
  const available = escrow.fundedAmount - escrow.releasedAmount;
  const isOverdue = (i: number) => {
    const due = dues[i];
    return typeof due === 'number' && now >= due * 1000;
  };

  return {
    canFund: isClient && (isCreated || isFunded) && remaining > 0n && !isTerminal,
    canReleaseMilestone: (i: number) => {
      if (!isClient || !isFunded || isTerminal) return false;
      const ms = escrow.milestones[i];
      if (!ms || ms.released) return false;
      return available >= ms.amount;
    },
    canCancel: isClient && (isCreated || isFunded) && !isTerminal,
    canSetDue: isClient && (isCreated || isFunded) && !isTerminal && escrow.milestones.length > 0,
    canReclaimMilestone: (i: number) => {
      if (!isClient || !isFunded || isTerminal) return false;
      const ms = escrow.milestones[i];
      if (!ms || ms.released) return false;
      return isOverdue(i) && available >= ms.amount;
    },
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<TxStatus, string> = {
  idle: '',
  simulating: 'Simulating transaction…',
  awaiting_signature: 'Waiting for signature…',
  submitting: 'Submitting…',
  confirmed: 'Confirmed!',
  error: '',
};

const STATUS_NAMES: Record<ContractStatus, string> = {
  Created: 'Created',
  Funded: 'Funded',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
  Disputed: 'Disputed',
  Resolved: 'Resolved',
};

function xlm(stroops: bigint): string {
  return `${formatStroops(stroops)} XLM`;
}

// ── TxProgress ────────────────────────────────────────────────────────────────

type TxProgressProps = { status: TxStatus; error: string | null; txHash: string | null };
function TxProgress({ status, error, txHash }: TxProgressProps) {
  if (status === 'idle') return null;
  if (status === 'error')
    return (
      <p role="alert" className="alert alert-error tx-progress small">
        {error ?? 'An error occurred.'}
      </p>
    );
  if (status === 'confirmed')
    return (
      <p role="status" className="alert tx-progress tx-progress-ok small">
        Confirmed!{' '}
        {txHash && (
          <a
            href={explorerTxUrl(txHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="alert-link"
          >
            View on Explorer
          </a>
        )}
      </p>
    );
  return (
    <p role="status" aria-live="polite" className="tx-progress small muted">
      {STATUS_LABELS[status]}
    </p>
  );
}

// ── CancelDialog ──────────────────────────────────────────────────────────────

type CancelDialogProps = {
  refundAmount: bigint;
  onConfirm: () => void;
  onDismiss: () => void;
  titleId: string;
};
function CancelDialog({ refundAmount, onConfirm, onDismiss, titleId }: CancelDialogProps) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onDismiss]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="onchain-dialog-backdrop"
    >
      <div className="confirm onchain-dialog">
        <div className="confirm-body">
          <h2 id={titleId} className="confirm-title">
            Cancel contract?
          </h2>
          <p className="confirm-description">
            This will cancel the contract and refund{' '}
            <strong aria-label={`${xlm(refundAmount)} will be refunded`}>
              {xlm(refundAmount)}
            </strong>{' '}
            to you.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              onClick={onConfirm}
              autoFocus
              className="btn btn-danger"
            >
              Confirm cancel
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="btn btn-secondary"
            >
              Go back
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── ReclaimDialog ─────────────────────────────────────────────────────────────

type ReclaimDialogProps = {
  milestoneTitle: string;
  milestoneIndex: number;
  amount: bigint;
  dueAt: number;
  onConfirm: () => void;
  onDismiss: () => void;
  titleId: string;
};
function ReclaimDialog({
  milestoneTitle,
  milestoneIndex,
  amount,
  dueAt,
  onConfirm,
  onDismiss,
  titleId,
}: ReclaimDialogProps) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onDismiss]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="onchain-dialog-backdrop"
    >
      <div className="confirm onchain-dialog">
        <div className="confirm-body">
          <h2 id={titleId} className="confirm-title">
            Reclaim overdue milestone {milestoneIndex + 1}?
          </h2>
          <p className="confirm-description">
            The deadline for{' '}
            <strong>{milestoneTitle || `Milestone ${milestoneIndex + 1}`}</strong>{' '}
            passed on {formatDueAbsolute(dueAt)}. Confirming reclaims{' '}
            <strong aria-label={`${xlm(amount)} will be returned to you`}>
              {xlm(amount)}
            </strong>{' '}
            from escrow back to you.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              onClick={onConfirm}
              autoFocus
              className="btn btn-danger"
            >
              Confirm reclaim
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="btn btn-secondary"
            >
              Go back
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── PartyDialog (fund / release verification) ────────────────────────────────

type PartyDialogProps = {
  titleId: string;
  heading: string;
  description: React.ReactNode;
  confirmLabel: string;
  counterpartyAddress: string;
  counterpartyLabel: string;
  onConfirm: () => void;
  onDismiss: () => void;
};
/**
 * Shared confirmation shell for money-moving actions. It always shows the
 * counterparty's AddressBadge — identicon plus expandable full address — so a
 * poisoned lookalike is caught before funds move.
 */
function PartyDialog({
  titleId,
  heading,
  description,
  confirmLabel,
  counterpartyAddress,
  counterpartyLabel,
  onConfirm,
  onDismiss,
}: PartyDialogProps) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onDismiss]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="onchain-dialog-backdrop"
    >
      <div className="confirm onchain-dialog">
        <div className="confirm-body">
          <h2 id={titleId} className="confirm-title">
            {heading}
          </h2>
          <p className="confirm-description">{description}</p>
          <p className="confirm-description">
            Verify the {counterpartyLabel.toLowerCase()} receiving the funds:
          </p>
          <p className="onchain-counterparty">
            <AddressBadge
              address={counterpartyAddress}
              label={counterpartyLabel}
              copyLabel={`Copy ${counterpartyLabel.toLowerCase()} address`}
            />
          </p>
          <div className="confirm-actions">
            <button type="button" onClick={onConfirm} autoFocus className="btn btn-primary">
              {confirmLabel}
            </button>
            <button type="button" onClick={onDismiss} className="btn btn-secondary">
              Go back
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export type OnChainEscrowActionsProps = { id: number };

export default function OnChainEscrowActions({ id }: OnChainEscrowActionsProps) {
  const { address } = useWallet();
  const [escrow, setEscrow] = useState<OnChainEscrow | null>(null);
  const [dues, setDues] = useState<MilestoneDue[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const [depositInput, setDepositInput] = useState('');
  const [showCancel, setShowCancel] = useState(false);
  const [reclaimIndex, setReclaimIndex] = useState<number | null>(null);
  /** Money-moving confirmations: fund intent and release intent per milestone. */
  const [confirmFund, setConfirmFund] = useState(false);
  const [releaseIndex, setReleaseIndex] = useState<number | null>(null);
  const submitController = useRef<AbortController | null>(null);

  const cancelTitleId = useId();
  const reclaimTitleId = useId();
  const fundTitleId = useId();
  const releaseTitleId = useId();
  const depositInputId = useId();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getContract(id);
      setEscrow(data);
      // A failed deadline read must never break the contract view: the
      // milestone simply renders without a due chip until the next refresh.
      setDues(await getMilestoneDues(id, data.milestones.length).catch(() => []));
      const remaining = data.totalAmount - data.fundedAmount;
      if (remaining > 0n) setDepositInput(formatStroops(remaining));
    } catch (err) {
      setLoadError(parseContractError(err));
    } finally {
      setLoading(false);
      setNowMs(Date.now());
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Keep overdue badges honest without a manual refresh.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () => () => {
      submitController.current?.abort();
    },
    [],
  );

  const guards = computeGuards(escrow, address ?? null, dues, nowMs);
  const isClient =
    escrow ? (address ?? '').toLowerCase() === escrow.client.toLowerCase() : false;

  const runTx = useCallback(
    async (buildFn: () => Promise<{ xdr: string; networkPassphrase: string }>) => {
      if (!address) return;
      submitController.current?.abort();
      const controller = new AbortController();
      submitController.current = controller;
      setTxStatus('idle');
      setTxError(null);
      setTxHash(null);
      try {
        const { xdr } = await buildFn();
        const hash = await simulateSignSubmit(xdr, address, (s, detail) => {
          if (controller.signal.aborted) return;
          setTxStatus(s);
          if (s === 'confirmed' && detail) setTxHash(detail);
        }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setTxHash(hash);
        setTxStatus('confirmed');
        await load();
      } catch (err) {
        if (isTransactionCancelled(err) || controller.signal.aborted) return;
        setTxStatus('error');
        setTxError(parseContractError(err));
      }
    },
    [address, load]
  );

  const handleDeposit = () => {
    if (!address || !escrow) return;
    const xlmVal = parseFloat(depositInput);
    if (isNaN(xlmVal) || xlmVal <= 0) {
      setTxStatus('error');
      setTxError('Please enter a valid amount greater than 0.');
      return;
    }
    const stroops = BigInt(Math.round(xlmVal * 10_000_000));
    const remaining = escrow.totalAmount - escrow.fundedAmount;
    if (stroops > remaining) {
      setTxStatus('error');
      setTxError(`Amount exceeds remaining: ${xlm(remaining)}.`);
      return;
    }
    // Validation passed — open the confirmation dialog.
    setConfirmFund(true);
  };

  const handleRelease = (index: number) => {
    if (!address) return;
    runTx(() => buildReleaseTx(id, index, address));
  };

  const handleReleaseConfirm = () => {
    const index = releaseIndex;
    setReleaseIndex(null);
    if (index === null) return;
    handleRelease(index);
  };

  const handleCancelConfirm = () => {
    setShowCancel(false);
    if (!address) return;
    runTx(() => buildCancelTx(id, address));
  };

  const handleSaveDues = (values: MilestoneDue[]) => {
    if (!address) return;
    runTx(() => buildSetMilestoneDueTx(id, values, address));
  };

  const handleReclaimConfirm = () => {
    const index = reclaimIndex;
    setReclaimIndex(null);
    if (index === null || !address) return;
    runTx(() => buildReclaimOverdueTx(id, index, address));
  };

  const handleFundConfirm = () => {
    setConfirmFund(false);
    if (!address || !escrow) return;
    const xlmVal = parseFloat(depositInput);
    const stroops = BigInt(Math.round(xlmVal * 10_000_000));
    runTx(() => buildDepositTx(id, stroops, address));
  };

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Loading contract"
        className="card"
      >
        <p className="small muted">Loading contract…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="alert alert-error">
        <p className="small">{loadError}</p>
      </div>
    );
  }

  if (!escrow) return null;

  const remaining = escrow.totalAmount - escrow.fundedAmount;
  const refundAmount = escrow.fundedAmount - escrow.releasedAmount;
  const isBusy =
    txStatus === 'simulating' ||
    txStatus === 'awaiting_signature' ||
    txStatus === 'submitting';

  return (
    <>
      {showCancel && (
        <CancelDialog
          refundAmount={refundAmount}
          onConfirm={handleCancelConfirm}
          onDismiss={() => setShowCancel(false)}
          titleId={cancelTitleId}
        />
      )}

      {reclaimIndex !== null && escrow.milestones[reclaimIndex] && typeof dues[reclaimIndex] === 'number' && (
        <ReclaimDialog
          milestoneTitle={escrow.milestones[reclaimIndex].title}
          milestoneIndex={reclaimIndex}
          amount={escrow.milestones[reclaimIndex].amount}
          dueAt={dues[reclaimIndex] as number}
          onConfirm={handleReclaimConfirm}
          onDismiss={() => setReclaimIndex(null)}
          titleId={reclaimTitleId}
        />
      )}

      {confirmFund && (
        <PartyDialog
          titleId={fundTitleId}
          heading="Fund contract?"
          description={
            <>
              This deposits <strong>{xlm(remaining)}</strong> into escrow for contract #{id}.
            </>
          }
          confirmLabel="Confirm fund"
          counterpartyAddress={escrow.freelancer}
          counterpartyLabel="Freelancer"
          onConfirm={handleFundConfirm}
          onDismiss={() => setConfirmFund(false)}
        />
      )}

      {releaseIndex !== null && escrow.milestones[releaseIndex] && (
        <PartyDialog
          titleId={releaseTitleId}
          heading={`Release milestone ${releaseIndex + 1}?`}
          description={
            <>
              This releases{' '}
              <strong>{xlm(escrow.milestones[releaseIndex].amount)}</strong> for{' '}
              {escrow.milestones[releaseIndex].title || `Milestone ${releaseIndex + 1}`}.
            </>
          }
          confirmLabel="Confirm release"
          counterpartyAddress={escrow.freelancer}
          counterpartyLabel="Freelancer"
          onConfirm={handleReleaseConfirm}
          onDismiss={() => setReleaseIndex(null)}
        />
      )}

      <section
        aria-labelledby="onchain-actions-heading"
        className="card stack onchain-actions"
      >
        <div>
          <p className="onchain-eyebrow small muted">On-chain Actions</p>
          <h2
            id="onchain-actions-heading"
            className="onchain-heading"
          >
            Contract #{id}
          </h2>
          <dl className="onchain-meta small">
            <div>
              <dt className="muted">Status</dt>
              <dd>{STATUS_NAMES[escrow.status]}</dd>
            </div>
            <div>
              <dt className="muted">Total</dt>
              <dd>{xlm(escrow.totalAmount)}</dd>
            </div>
            <div>
              <dt className="muted">Funded</dt>
              <dd>{xlm(escrow.fundedAmount)}</dd>
            </div>
            <div>
              <dt className="muted">Released</dt>
              <dd>{xlm(escrow.releasedAmount)}</dd>
            </div>
            <div>
              <dt className="muted">Client</dt>
              <dd>
                <AddressBadge
                  address={escrow.client}
                  label="Client"
                  copyLabel="Copy client address"
                />
              </dd>
            </div>
            <div>
              <dt className="muted">Freelancer</dt>
              <dd>
                <AddressBadge
                  address={escrow.freelancer}
                  label="Freelancer"
                  copyLabel="Copy freelancer address"
                />
              </dd>
            </div>
          </dl>
        </div>

        {/* Read-only note for non-client */}
        {!isClient && (
          <p className="notice small muted">
            Only the client can take actions on this contract. You are viewing in read-only mode.
          </p>
        )}

        {/* Fund section */}
        {guards.canFund && (
          <div className="onchain-section stack">
            <h3>Fund contract</h3>
            <p className="small muted">
              Remaining to fund: <strong>{xlm(remaining)}</strong>
            </p>
            <div className="row">
              <label htmlFor={depositInputId} className="sr-only">
                Amount in XLM
              </label>
              <input
                id={depositInputId}
                type="number"
                min="0"
                step="0.0000001"
                value={depositInput}
                onChange={(e) => setDepositInput(e.target.value)}
                disabled={isBusy}
                placeholder="Amount in XLM"
                aria-label="Deposit amount in XLM"
                className="input"
              />
              <button
                type="button"
                onClick={handleDeposit}
                disabled={isBusy}
                aria-label="Fund contract"
                className="btn btn-primary"
              >
                Fund
              </button>
            </div>
          </div>
        )}

        {/* Milestone due dates (client only, all-or-nothing vector) */}
        {guards.canSetDue && (
          <div className="onchain-section stack">
            <h3>Milestone due dates</h3>
            <MilestoneDueEditor
              milestones={escrow.milestones}
              initialDues={dues}
              busy={isBusy}
              onSave={handleSaveDues}
            />
          </div>
        )}

        {/* Milestones */}
        {escrow.milestones.length > 0 && (
          <div className="onchain-section stack">
            <h3>Milestones</h3>
            <ul className="onchain-milestones">
              {escrow.milestones.map((ms, i) => {
                const dueStateOfMs = dueState(dues[i] ?? null, nowMs, ms.released);
                const dueAt = typeof dues[i] === 'number' ? (dues[i] as number) : null;
                return (
                  <li
                    key={i}
                    className="onchain-milestone-item"
                  >
                    <span className="onchain-milestone-label small">
                      {ms.title || `Milestone ${i + 1}`}{' '}
                      <span className="muted">— {xlm(ms.amount)}</span>
                      {ms.released && (
                        <span className="onchain-released">(released)</span>
                      )}
                      {dueStateOfMs === 'overdue' && dueAt !== null && (
                        <span className="onchain-due onchain-due-overdue small">
                          ⚠ Overdue — due {formatDueAbsolute(dueAt)} ({formatDueRelative(dueAt, nowMs)})
                        </span>
                      )}
                      {(dueStateOfMs === 'upcoming' || dueStateOfMs === 'due-soon') && dueAt !== null && (
                        <span className="onchain-due small muted">
                          Due {formatDueAbsolute(dueAt)} ({formatDueRelative(dueAt, nowMs)})
                        </span>
                      )}
                    </span>
                    {guards.canReleaseMilestone(i) && (
                      <button
                        type="button"
                        onClick={() => setReleaseIndex(i)}
                        disabled={isBusy}
                        aria-label={`Release milestone ${i + 1}: ${ms.title || ''} (${xlm(ms.amount)})`}
                        className="btn btn-secondary btn-sm"
                      >
                        Release
                      </button>
                    )}
                    {guards.canReclaimMilestone(i) && (
                      <button
                        type="button"
                        onClick={() => setReclaimIndex(i)}
                        disabled={isBusy}
                        aria-label={`Reclaim overdue milestone ${i + 1}: ${ms.title || ''} (${xlm(ms.amount)})`}
                        className="btn btn-danger btn-sm"
                      >
                        Reclaim
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Cancel */}
        {guards.canCancel && (
          <div className="onchain-section">
            <button
              type="button"
              onClick={() => setShowCancel(true)}
              disabled={isBusy}
              aria-label="Cancel contract"
              className="btn btn-danger onchain-cancel-btn"
            >
              Cancel contract
            </button>
          </div>
        )}

        <TxProgress status={txStatus} error={txError} txHash={txHash} />
      </section>
    </>
  );
}
