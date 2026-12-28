'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import type { EscrowContract } from '@/lib/api';
import { MilestoneTimeline } from '@/components/milestones/MilestoneTimeline';
import { AddressBadge } from '@/components/AddressBadge';
import { useT } from '@/i18n/I18nProvider';

export interface EscrowCardProps {
  contract: EscrowContract;
  busy?: boolean;
  /** An optimistic update is in flight: the card shows the expected result. */
  optimistic?: boolean;
  /** Card-local error for the last failed action, with an optional Retry. */
  error?: { message: string; detail?: string } | null;
  onRetry?: () => void;
  /** Extra controls rendered next to the status badge (e.g. a watch toggle). */
  headerActions?: ReactNode;
  /** Extra controls rendered after the built-in action buttons. */
  extraActions?: ReactNode;
  /** Replaces the built-in rating buttons / "Rated" note on completed escrows when provided. */
  ratingSlot?: ReactNode;
  /** Replaces the built-in "Resolve 50/50" button on disputed escrows when provided. */
  resolveSlot?: ReactNode;
  onFund?: (contract: EscrowContract, amount: number) => void;
  onReleaseNext?: (contract: EscrowContract, milestoneIndex: number) => void;
  onDispute?: (contract: EscrowContract, trigger: HTMLButtonElement) => void;
  onCancel?: (contract: EscrowContract) => void;
  onResolve?: (contract: EscrowContract) => void;
  onRate?: (contract: EscrowContract, rating: number) => void;
}

export function EscrowCard({
  contract,
  busy = false,
  optimistic = false,
  error = null,
  onRetry,
  headerActions,
  extraActions,
  ratingSlot,
  resolveSlot,
  onFund,
  onReleaseNext,
  onDispute,
  onCancel,
  onResolve,
  onRate,
}: EscrowCardProps) {
  const t = useT();
  const next = contract.milestones.find((m) => !m.released);
  const active = contract.status === 'Created' || contract.status === 'Funded';
  const pct = contract.totalAmount
    ? Math.min(100, Math.max(0, Math.round((contract.releasedAmount / contract.totalAmount) * 100)))
    : 0;
  const progressValueText = t('card.progressValueText', {
    released: contract.releasedAmount,
    total: contract.totalAmount,
    token: contract.token,
  });
  const headingId = `escrow-heading-${contract.id}`;

  return (
    <article
      className="card escrow-card"
      id={`escrow-${contract.id}`}
      tabIndex={-1}
      aria-labelledby={headingId}
      aria-busy={busy}
      style={optimistic ? { opacity: 0.8 } : undefined}
    >
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 id={headingId} style={{ margin: 0 }}>
          <Link href={`/contracts/${contract.id}`}>
            #{contract.id} {contract.title}
          </Link>
        </h3>
        <div className="row" style={{ gap: 8 }}>
          {headerActions}
          <span className={`badge badge-${contract.status}`}>{contract.status}</span>
        </div>
      </div>

      <p className="small muted address-parties" style={{ margin: '6px 0 12px' }}>
        {t('card.clientLabel')}{' '}
        <AddressBadge
          address={contract.client}
          label={t('card.clientLabel')}
          copyLabel={t('card.copyClientAriaLabel')}
        />{' '}
        <span aria-hidden="true">&rarr; {t('card.freelancerLabel')} </span>
        <span className="sr-only">{t('card.paysFreelancer')} </span>
        <AddressBadge
          address={contract.freelancer}
          label={t('card.freelancerLabel')}
          copyLabel={t('card.copyFreelancerAriaLabel')}
        />
      </p>

      <div
        className="progress"
        role="progressbar"
        aria-label={t('card.progressAriaLabel', { id: contract.id })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={progressValueText}
      >
        <span style={{ width: `${pct}%` }} />
      </div>

      <p className="small muted" style={{ margin: '8px 0 0' }}>
        {t('card.released', {
          released: contract.releasedAmount,
          total: contract.totalAmount,
          token: contract.token,
        })}{' '}
        &middot;{' '}
        {t('card.inEscrow', {
          held: contract.fundedAmount - contract.releasedAmount,
          token: contract.token,
        })}
      </p>

      <MilestoneTimeline
        contract={contract}
        busy={busy}
        showSummary={false}
        onRelease={(index) => onReleaseNext?.(contract, index)}
      />

      {error && (
        <div className="alert alert-error row" role="alert" title={error.detail} style={{ marginTop: 10, justifyContent: 'space-between' }}>
          <span>{error.message}</span>
          {onRetry && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onRetry}
              aria-label={t('card.retryAriaLabel', { id: contract.id })}
            >
              {t('card.retry')}
            </button>
          )}
        </div>
      )}

      <div className="row">
        {active && contract.fundedAmount < contract.totalAmount && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            aria-label={t('card.fundAriaLabel', {
              amount: contract.totalAmount - contract.fundedAmount,
              token: contract.token,
              id: contract.id,
              title: contract.title,
            })}
            aria-describedby={headingId}
            onClick={() => onFund?.(contract, contract.totalAmount - contract.fundedAmount)}
          >
            {t('card.fund', {
              amount: contract.totalAmount - contract.fundedAmount,
              token: contract.token,
            })}
          </button>
        )}
        {active && next && contract.fundedAmount - contract.releasedAmount >= next.amount && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            aria-label={t('card.releaseAriaLabel', { id: contract.id, title: contract.title })}
            aria-describedby={headingId}
            onClick={() => onReleaseNext?.(contract, next.index)}
          >
            {t('card.releaseNext')}
          </button>
        )}
        {active && (
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              aria-label={t('card.disputeAriaLabel', { id: contract.id, title: contract.title })}
              aria-describedby={headingId}
              onClick={(event) => onDispute?.(contract, event.currentTarget)}
            >
              {t('card.dispute')}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busy}
              aria-label={t('card.cancelAriaLabel', { id: contract.id, title: contract.title })}
              aria-describedby={headingId}
              onClick={() => onCancel?.(contract)}
            >
              {t('card.cancel')}
            </button>
          </>
        )}
        {contract.status === 'Disputed' && resolveSlot === undefined && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            aria-label={t('card.resolveAriaLabel', { id: contract.id, title: contract.title })}
            aria-describedby={headingId}
            onClick={() => onResolve?.(contract)}
          >
            {t('card.resolve5050')}
          </button>
        )}
        {contract.status === 'Completed' && ratingSlot !== undefined && ratingSlot}
        {contract.status === 'Completed' && ratingSlot === undefined && !contract.reputationIssued && (
          <>
            <span className="small muted">{t('card.rateFreelancer')}</span>
            {[1, 2, 3, 4, 5].map((r) => (
              <button
                key={r}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                aria-label={t('card.rateAriaLabel', { rating: r, id: contract.id, title: contract.title })}
                aria-describedby={headingId}
                onClick={() => onRate?.(contract, r)}
              >
                {r}
              </button>
            ))}
          </>
        )}
        {contract.status === 'Completed' && ratingSlot === undefined && contract.reputationIssued && (
          <span className="small muted">{t('card.ratedThanks')}</span>
        )}
        {extraActions}
        <Link
          href={`/contracts/${contract.id}/activity`}
          className="btn btn-secondary btn-sm"
          aria-label={`View on-chain activity for escrow #${contract.id} ${contract.title}`}
        >
          {t('card.activity')}
        </Link>
      </div>
      {contract.status === 'Disputed' && resolveSlot}
    </article>
  );
}
