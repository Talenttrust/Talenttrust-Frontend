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
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useIsArbiter } from '@/lib/stellar/useIsArbiter';
import OnChainDisputePanel from './OnChainDisputePanel';
import { OnChainMilestoneReview } from './OnChainMilestoneReview';
import { OnChainRatingPanel } from './OnChainRatingPanel';
import { StorageTtlNotice } from './StorageTtlNotice';
import ChangeOrderPanel from './ChangeOrderPanel';
import SettlementPanel from './SettlementPanel';

// ── Guard logic (pure, exported for tests) ───────────────────────────────────

export type ActionGuards = {
  canFund: boolean;
  canReleaseMilestone: (index: number) => boolean;
  canCancel: boolean;
  canRateFreelancer: boolean;
  canRateClient: boolean;
  canDispute: boolean;
  canResolve: boolean;
  /** The client may replace the whole deadline vector (Created or Funded). */
  canSetDue: boolean;
  /** True for an unreleased milestone whose deadline has passed. */
  canReclaimMilestone: (index: number) => boolean;
  isFreelancer: boolean;
};

export function computeGuards(
  escrow: OnChainEscrow | null,
  callerAddress: string | null,
  duesOrArbiter: MilestoneDue[] | boolean = [],
  now: number = Date.now(),
  isArbiterArg = false,
): ActionGuards {
  const dues = Array.isArray(duesOrArbiter) ? duesOrArbiter : [];
  const isArbiter =
    typeof duesOrArbiter === 'boolean' ? duesOrArbiter : isArbiterArg;

  if (!escrow || !callerAddress) {
    return {
      canFund: false,
      canReleaseMilestone: () => false,
      canCancel: false,
      canRateFreelancer: false,
      canRateClient: false,
      canDispute: false,
      canResolve: false,
      canSetDue: false,
      canReclaimMilestone: () => false,
      isFreelancer: false,
    };
  }

  const caller = callerAddress.toLowerCase();
  const isClient = escrow.client.toLowerCase() === caller;
  const isFreelancer = escrow.freelancer.toLowerCase() === caller;
  const isCreated = escrow.status === 'Created';
  const isFunded = escrow.status === 'Funded';
  const isCompleted = escrow.status === 'Completed';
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
    canRateFreelancer: isClient && isCompleted,
    canRateClient: isFreelancer && isCompleted,
    canDispute: (isClient || isFreelancer) && isFunded,
    canResolve: isArbiter && escrow.status === 'Disputed',
    canSetDue:
      isClient &&
      (isCreated || isFunded) &&
      !isTerminal &&
      escrow.milestones.length > 0,
    canReclaimMilestone: (i: number) => {
      if (!isClient || !isFunded || isTerminal) return false;
      const ms = escrow.milestones[i];
      if (!ms || ms.released) return false;
      return isOverdue(i) && available >= ms.amount;
    },
    isFreelancer,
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

// ── Confirmation dialogs ──────────────────────────────────────────────────────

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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDismiss]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="onchain-dialog-backdrop"
    >
      <div className="confirm onchain-dialog">
        <div className="confirm-body stack">
          <h2 id={titleId} className="confirm-title">
            {heading}
          </h2>
          <p className="confirm-description small">{description}</p>
          <div className="small">
            <span className="muted">{counterpartyLabel}: </span>
            <AddressBadge
              address={counterpartyAddress}
              label={counterpartyLabel}
              copyLabel={`Copy ${counterpartyLabel.toLowerCase()} address`}
            />
          </div>
          <div className="confirm-actions row">
            <button
              type="button"
              onClick={onConfirm}
              className="btn btn-primary"
            >
              {confirmLabel}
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDismiss]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="onchain-dialog-backdrop"
    >
      <div className="confirm onchain-dialog">
        <div className="confirm-body stack">
          <h2 id={titleId} className="confirm-title">
            Reclaim overdue milestone {milestoneIndex + 1}?
          </h2>
          <p className="confirm-description small">
            Reclaim <strong>{xlm(amount)}</strong> for{' '}
            {milestoneTitle || `Milestone ${milestoneIndex + 1}`} (due{' '}
            {formatDueAbsolute(dueAt)}).
          </p>
          <div className="confirm-actions row">
            <button
              type="button"
              onClick={onConfirm}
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

// ── TxProgress ────────────────────────────────────────────────────────────────

type TxProgressProps = {
  status: TxStatus;
  error: string | null;
  txHash: string | null;
  id?: string;
};

function TxProgress({ status, error, txHash, id }: TxProgressProps) {
  if (status === 'idle') return null;
  if (status === 'error')
    return (
      <p id={id} role="alert" className="alert alert-error tx-progress small">
        {error ?? 'An error occurred.'}
      </p>
    );
  if (status === 'confirmed')
    return (
      <p id={id} role="status" className="alert tx-progress tx-progress-ok small">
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
    <p id={id} role="status" aria-live="polite" className="tx-progress small muted">
      {STATUS_LABELS[status]}
    </p>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export type OnChainEscrowActionsProps = { id: number };

export default function OnChainEscrowActions({ id }: OnChainEscrowActionsProps) {
  const { address } = useWallet();
  const confirm = useConfirm();
  const isArbiter = useIsArbiter();
  const [escrow, setEscrow] = useState<OnChainEscrow | null>(null);
  const [dues, setDues] = useState<MilestoneDue[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const [depositInput, setDepositInput] = useState('');
  /** Money-moving confirmations: fund intent, release intent, and reclaim intent. */
  const [confirmFund, setConfirmFund] = useState(false);
  const [releaseIndex, setReleaseIndex] = useState<number | null>(null);
  const [reclaimIndex, setReclaimIndex] = useState<number | null>(null);
  const submitController = useRef<AbortController | null>(null);

  const fundTitleId = useId();
  const releaseTitleId = useId();
  const reclaimTitleId = useId();
  const depositInputId = useId();
  const txProgressId = useId();

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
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
        setNowMs(Date.now());
        if (!silent) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    void load();
  }, [load]);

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

  const guards = computeGuards(
    escrow,
    address ?? null,
    dues,
    nowMs,
    isArbiter === true,
  );
  const isClient = escrow
    ? (address ?? '').toLowerCase() === escrow.client.toLowerCase()
    : false;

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
        const hash = await simulateSignSubmit(
          xdr,
          address,
          (s, detail) => {
            if (controller.signal.aborted) return;
            setTxStatus(s);
            if (s === 'confirmed' && detail) setTxHash(detail);
          },
          { signal: controller.signal },
        );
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
    [address, load],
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

  // Cancel contract: show shared ConfirmDialog via useConfirm.
  // If the user confirms, run the cancel transaction.
  const handleCancel = async () => {
    if (!address || !escrow) return;
    const cancelRefund = escrow.fundedAmount - escrow.releasedAmount;
    const confirmed = await confirm({
      title: 'Cancel contract?',
      description: (
        <>
          This will cancel the contract and refund{' '}
          <strong aria-label={`${xlm(cancelRefund)} will be refunded`}>
            {xlm(cancelRefund)}
          </strong>{' '}
          to you.
        </>
      ),
      tone: 'danger',
      confirmLabel: 'Confirm cancel',
      cancelLabel: 'Go back',
    });
    if (!confirmed) return;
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
      <>
        <StorageTtlNotice id={id} />
        <div role="status" aria-label="Loading contract" className="card">
          <p className="small muted">Loading contract…</p>
        </div>
      </>
    );
  }

  if (loadError) {
    return (
      <>
        <StorageTtlNotice id={id} />
        <div role="alert" className="alert alert-error">
          <p className="small">{loadError}</p>
        </div>
      </>
    );
  }

  if (!escrow) return <StorageTtlNotice id={id} />;

  const remaining = escrow.totalAmount - escrow.fundedAmount;
  const isBusy =
    txStatus === 'simulating' ||
    txStatus === 'awaiting_signature' ||
    txStatus === 'submitting';

  return (
    <>
      <StorageTtlNotice id={id} />

      {reclaimIndex !== null &&
        escrow.milestones[reclaimIndex] &&
        typeof dues[reclaimIndex] === 'number' && (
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
          <h2 id="onchain-actions-heading" className="onchain-heading">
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

        {/* Read-only note for non-participants */}
        {!isClient && !guards.isFreelancer && (
          <p className="notice small muted">
            You are viewing this contract in read-only mode.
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

        <ChangeOrderPanel
          escrow={escrow}
          address={address ?? null}
          isBusy={isBusy}
          onSuccess={() => load(true)}
        />

        {/* Milestones */}
        {escrow.milestones.length > 0 && (
          <div className="onchain-section stack">
            <h3>Milestones</h3>
            <ul className="onchain-milestones">
              {escrow.milestones.map((ms, i) => {
                const dueStateOfMs = dueState(dues[i] ?? null, nowMs, ms.released);
                const dueAt =
                  typeof dues[i] === 'number' ? (dues[i] as number) : null;
                return (
                  <li key={i} className="onchain-milestone-item">
                    <span className="onchain-milestone-label small">
                      {ms.title || `Milestone ${i + 1}`}{' '}
                      <span className="muted">— {xlm(ms.amount)}</span>
                      {ms.released && (
                        <span className="onchain-released">(released)</span>
                      )}
                      {dueStateOfMs === 'overdue' && dueAt !== null && (
                        <span className="onchain-due onchain-due-overdue small">
                          ⚠ Overdue — due {formatDueAbsolute(dueAt)} (
                          {formatDueRelative(dueAt, nowMs)})
                        </span>
                      )}
                      {(dueStateOfMs === 'upcoming' ||
                        dueStateOfMs === 'due-soon') &&
                        dueAt !== null && (
                          <span className="onchain-due small muted">
                            Due {formatDueAbsolute(dueAt)} (
                            {formatDueRelative(dueAt, nowMs)})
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
                    {guards.isFreelancer && !ms.released && address && (
                      <OnChainMilestoneReview
                        escrow={escrow}
                        milestoneIndex={i}
                        address={address}
                        isBusy={isBusy}
                        onSuccess={load}
                        statusRegionId={txProgressId}
                      />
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

        {escrow.status === 'Disputed' && (
          <SettlementPanel
            escrow={escrow}
            address={address ?? null}
            isBusy={isBusy}
            onSuccess={() => load(true)}
          />
        )}

        {(guards.canDispute || guards.canResolve) && (
          <div className="onchain-section">
            <OnChainDisputePanel
              id={id}
              escrow={escrow}
              address={address ?? null}
              guards={guards}
              disabled={isBusy}
              onBusy={isBusy}
              onAfterSuccess={async () => {
                await load(true);
              }}
            />
          </div>
        )}

        {/* Cancel */}
        {guards.canCancel && (
          <div className="onchain-section">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isBusy}
              aria-label="Cancel contract"
              className="btn btn-danger onchain-cancel-btn"
            >
              Cancel contract
            </button>
          </div>
        )}

        {/* Ratings */}
        {guards.canRateFreelancer && (
          <div className="onchain-section stack">
            <h3>Rate freelancer</h3>
            <p className="small muted">
              Rate the freelancer&apos;s performance on a scale of 1-5
            </p>
            <OnChainRatingPanel id={id} mode="freelancer" />
          </div>
        )}

        {guards.canRateClient && (
          <div className="onchain-section stack">
            <h3>Rate client</h3>
            <p className="small muted">
              Rate the client&apos;s performance on a scale of 1-5
            </p>
            <OnChainRatingPanel id={id} mode="client" />
          </div>
        )}

        <TxProgress
          status={txStatus}
          error={txError}
          txHash={txHash}
          id={txProgressId}
        />
      </section>
    </>
  );
}
