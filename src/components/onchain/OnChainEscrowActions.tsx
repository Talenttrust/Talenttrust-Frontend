'use client';

import React, { useEffect, useState, useCallback, useId, useRef } from 'react';
import { useWallet } from '@/components/wallet/WalletProvider';
import { Amount, formatAmountValue } from '@/components/Amount';
import { useTokenMetadata } from '@/hooks/useTokenMetadata';
import {
  getContract,
  buildDepositTx,
  buildReleaseTx,
  buildCancelTx,
  ContractStatus,
  OnChainEscrow,
} from '@/lib/stellar/escrow';
import {
  formatTokenAmount,
  formatTokenAmountValue,
  parseTokenAmount,
  StroopConversionError,
} from '@/lib/stellar/stroops';
import type { TokenMetadata } from '@/lib/stellar/token';
import { simulateSignSubmit, TxStatus } from '@/lib/stellar/submit';
import { isTransactionCancelled } from '@/lib/stellar/transaction';
import { parseContractError } from '@/lib/stellar/errors';
import { explorerTxUrl } from '@/lib/stellar/config';

// ── Guard logic (pure, exported for tests) ───────────────────────────────────

export type ActionGuards = {
  canFund: boolean;
  canReleaseMilestone: (index: number) => boolean;
  canCancel: boolean;
};

export function computeGuards(
  escrow: OnChainEscrow | null,
  callerAddress: string | null
): ActionGuards {
  if (!escrow || !callerAddress) {
    return { canFund: false, canReleaseMilestone: () => false, canCancel: false };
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

  return {
    canFund: isClient && (isCreated || isFunded) && remaining > 0n && !isTerminal,
    canReleaseMilestone: (i: number) => {
      if (!isClient || !isFunded || isTerminal) return false;
      const ms = escrow.milestones[i];
      if (!ms || ms.released) return false;
      const available = escrow.fundedAmount - escrow.releasedAmount;
      return available >= ms.amount;
    },
    canCancel: isClient && (isCreated || isFunded) && !isTerminal,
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
  token: string;
  metadata: TokenMetadata;
  onConfirm: () => void;
  onDismiss: () => void;
  titleId: string;
};
function CancelDialog({ refundAmount, token, metadata, onConfirm, onDismiss, titleId }: CancelDialogProps) {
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
            <strong
              aria-label={`${formatTokenAmount(refundAmount, metadata.decimals, metadata.symbol)} will be refunded`}
            >
              <Amount value={refundAmount} token={token} />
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

// ── Main component ────────────────────────────────────────────────────────────

export type OnChainEscrowActionsProps = { id: number };

export default function OnChainEscrowActions({ id }: OnChainEscrowActionsProps) {
  const { address } = useWallet();
  const [escrow, setEscrow] = useState<OnChainEscrow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const [depositInput, setDepositInput] = useState('');
  const [showCancel, setShowCancel] = useState(false);
  const submitController = useRef<AbortController | null>(null);
  const lastPrefill = useRef<{ key: string; value: string } | null>(null);
  const { metadata } = useTokenMetadata(escrow?.token ?? null);
  const metadataRef = useRef(metadata);
  metadataRef.current = metadata;

  const cancelTitleId = useId();
  const depositInputId = useId();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getContract(id);
      setEscrow(data);
      const remaining = data.totalAmount - data.fundedAmount;
      if (remaining > 0n) {
        const decimals = metadataRef.current.decimals;
        const initial = formatTokenAmountValue(remaining, decimals);
        lastPrefill.current = {
          key: `${data.id}:${data.token}:${remaining}:${decimals}`,
          value: initial,
        };
        setDepositInput(initial);
      }
    } catch (err) {
      setLoadError(parseContractError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!escrow) return;
    const remaining = escrow.totalAmount - escrow.fundedAmount;
    if (remaining <= 0n) {
      lastPrefill.current = null;
      return;
    }
    const formatted = formatTokenAmountValue(remaining, metadata.decimals);
    const prefillKey = `${escrow.id}:${escrow.token}:${remaining}:${metadata.decimals}`;
    if (lastPrefill.current?.key === prefillKey) return;
    const previous = lastPrefill.current;
    setDepositInput((current) => {
      if (previous === null || current === previous.value || current === '') return formatted;
      return current;
    });
    lastPrefill.current = { key: prefillKey, value: formatted };
  }, [escrow, metadata.decimals]);

  useEffect(
    () => () => {
      submitController.current?.abort();
    },
    [],
  );

  const guards = computeGuards(escrow, address ?? null);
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
    let amount: bigint;
    try {
      amount = parseTokenAmount(depositInput, metadata.decimals);
    } catch (err) {
      setTxStatus('error');
      setTxError(
        err instanceof StroopConversionError
          ? err.message
          : 'Please enter a valid amount greater than 0.',
      );
      return;
    }
    const remaining = escrow.totalAmount - escrow.fundedAmount;
    if (amount > remaining) {
      setTxStatus('error');
      setTxError(
        `Amount exceeds remaining: ${formatTokenAmount(remaining, metadata.decimals, metadata.symbol)}.`,
      );
      return;
    }
    runTx(() => buildDepositTx(id, amount, address));
  };

  const handleRelease = (index: number) => {
    if (!address) return;
    runTx(() => buildReleaseTx(id, index, address));
  };

  const handleCancelConfirm = () => {
    setShowCancel(false);
    if (!address) return;
    runTx(() => buildCancelTx(id, address));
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
          token={escrow.token}
          metadata={metadata}
          onConfirm={handleCancelConfirm}
          onDismiss={() => setShowCancel(false)}
          titleId={cancelTitleId}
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
              <dd><Amount value={escrow.totalAmount} token={escrow.token} /></dd>
            </div>
            <div>
              <dt className="muted">Funded</dt>
              <dd><Amount value={escrow.fundedAmount} token={escrow.token} /></dd>
            </div>
            <div>
              <dt className="muted">Released</dt>
              <dd><Amount value={escrow.releasedAmount} token={escrow.token} /></dd>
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
              Remaining to fund:{' '}
              <strong>
                <Amount value={remaining} token={escrow.token} />
              </strong>
            </p>
            <div className="row">
              <label htmlFor={depositInputId} className="sr-only">
                Amount in {metadata.symbol}
              </label>
              <input
                id={depositInputId}
                type="number"
                min="0"
                step={metadata.decimals === 0 ? '1' : `0.${'0'.repeat(metadata.decimals - 1)}1`}
                value={depositInput}
                onChange={(e) => setDepositInput(e.target.value)}
                disabled={isBusy}
                placeholder={`Amount in ${metadata.symbol}`}
                aria-label={`Deposit amount in ${metadata.symbol}`}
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

        {/* Milestones */}
        {escrow.milestones.length > 0 && (
          <div className="onchain-section stack">
            <h3>Milestones</h3>
            <ul className="onchain-milestones">
              {escrow.milestones.map((ms, i) => (
                <li
                  key={i}
                  className="onchain-milestone-item"
                >
                  <span className="onchain-milestone-label small">
                    {ms.title || `Milestone ${i + 1}`}{' '}
                    <span className="muted">
                      — <Amount value={ms.amount} token={escrow.token} />
                    </span>
                    {ms.released && (
                      <span className="onchain-released">(released)</span>
                    )}
                  </span>
                  {guards.canReleaseMilestone(i) && (
                    <button
                      type="button"
                      onClick={() => handleRelease(i)}
                      disabled={isBusy}
                      aria-label={`Release milestone ${i + 1}: ${ms.title || ''} (${formatAmountValue(ms.amount, metadata)})`}
                      className="btn btn-secondary btn-sm"
                    >
                      Release
                    </button>
                  )}
                </li>
              ))}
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
