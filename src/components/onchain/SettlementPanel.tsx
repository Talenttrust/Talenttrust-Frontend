'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  buildAcceptSettlementTx,
  buildProposeSettlementTx,
  buildWithdrawSettlementTx,
  getSettlement,
  type OnChainEscrow,
  type SettlementProposal,
} from '@/lib/stellar/escrow';
import { formatTokenAmount, parseTokenAmount } from '@/lib/stellar/stroops';
import { FALLBACK_METADATA } from '@/lib/stellar/token';
import { simulateSignSubmit, type TxStatus } from '@/lib/stellar/submit';
import { isTransactionCancelled } from '@/lib/stellar/transaction';
import { parseContractError } from '@/lib/stellar/errors';
import { explorerTxUrl } from '@/lib/stellar/config';

export type SettlementPanelProps = {
  escrow: OnChainEscrow;
  address: string | null;
  isBusy?: boolean;
  onSuccess?: () => void | Promise<void>;
  /** Token decimals used for input parsing and formatting (defaults to 7 / XLM). */
  decimals?: number;
  /** Token symbol used for payout display (defaults to 'XLM'). */
  symbol?: string;
};

export type ParsedSettlementAmount =
  | { amount: bigint; error: null }
  | { amount: null; error: string };

/**
 * Parse a user-entered settlement amount using `parseTokenAmount`.
 * Accepts explicit zero (full refund to client) alongside positive token
 * amounts up to `decimals` fractional digits.
 */
export function parseSettlementAmount(
  text: string,
  decimals: number,
): ParsedSettlementAmount {
  const trimmed = text.trim();
  if (!trimmed) {
    return { amount: null, error: 'Enter a freelancer payout amount.' };
  }
  if (/^0+(?:\.0+)?$/.test(trimmed)) {
    const fracPart = trimmed.split('.')[1] ?? '';
    if (fracPart.length > decimals) {
      return {
        amount: null,
        error: `Invalid amount "${text}": too many decimal places (max ${decimals}).`,
      };
    }
    return { amount: 0n, error: null };
  }
  try {
    return { amount: parseTokenAmount(trimmed, decimals), error: null };
  } catch (err) {
    return {
      amount: null,
      error: err instanceof Error ? err.message : 'Enter a valid amount.',
    };
  }
}

/** Compute the freelancer and client payouts from the held escrow balance. */
export function computeSettlementPayouts(
  held: bigint,
  freelancerAmount: bigint,
): { freelancer: bigint; client: bigint } {
  const safeHeld = held > 0n ? held : 0n;
  const client = safeHeld >= freelancerAmount ? safeHeld - freelancerAmount : 0n;
  return { freelancer: freelancerAmount, client };
}

const STATUS_LABELS: Record<TxStatus, string> = {
  idle: '',
  simulating: 'Simulating transaction…',
  awaiting_signature: 'Waiting for signature…',
  submitting: 'Submitting…',
  confirmed: 'Confirmed!',
  error: '',
};

function formatProposalDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export default function SettlementPanel({
  escrow,
  address,
  isBusy = false,
  onSuccess,
  decimals = FALLBACK_METADATA.decimals,
  symbol = FALLBACK_METADATA.symbol,
}: SettlementPanelProps) {
  const [proposal, setProposal] = useState<SettlementProposal | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [amountInput, setAmountInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);

  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const amountInputId = useId();

  const isDisputed = escrow.status === 'Disputed';
  const held =
    escrow.fundedAmount > escrow.releasedAmount
      ? escrow.fundedAmount - escrow.releasedAmount
      : 0n;

  const normalizedAddr = address ? address.toLowerCase() : null;
  const isClient =
    normalizedAddr !== null && normalizedAddr === escrow.client.toLowerCase();
  const isFreelancer =
    normalizedAddr !== null && normalizedAddr === escrow.freelancer.toLowerCase();
  const isParty = isClient || isFreelancer;

  const isProposer = Boolean(
    proposal &&
      normalizedAddr &&
      proposal.proposer.toLowerCase() === normalizedAddr,
  );
  const isCounterparty = Boolean(proposal && isParty && !isProposer);

  const refresh = useCallback(async () => {
    if (!isDisputed) return;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await getSettlement(escrow.id);
      setProposal(next);
      setDeclining(false);
    } catch (err) {
      setLoadError(parseContractError(err));
    } finally {
      setLoading(false);
    }
  }, [escrow.id, isDisputed]);

  useEffect(() => {
    if (!isDisputed) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    getSettlement(escrow.id)
      .then((next) => {
        if (!active) return;
        setProposal(next);
        setDeclining(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(parseContractError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [escrow.id, isDisputed]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const liveParse = useMemo(() => {
    if (!amountInput.trim()) return null;
    const parsed = parseSettlementAmount(amountInput, decimals);
    if (parsed.amount === null) {
      return { amount: null, exceedsHeld: false, error: parsed.error };
    }
    if (parsed.amount > held) {
      return {
        amount: parsed.amount,
        exceedsHeld: true,
        error: `Proposed amount exceeds held balance (${formatTokenAmount(held, decimals, symbol)}).`,
      };
    }
    return { amount: parsed.amount, exceedsHeld: false, error: null };
  }, [amountInput, decimals, held, symbol]);

  const txInFlight =
    txStatus === 'simulating' ||
    txStatus === 'awaiting_signature' ||
    txStatus === 'submitting';
  const disabled = isBusy || txInFlight;

  const runTx = useCallback(
    async (buildFn: () => Promise<{ xdr: string; networkPassphrase: string }>) => {
      if (!address) return;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setTxStatus('idle');
      setTxError(null);
      setTxHash(null);
      try {
        const { xdr } = await buildFn();
        const hash = await simulateSignSubmit(
          xdr,
          address,
          (status, detail) => {
            if (controller.signal.aborted) return;
            setTxStatus(status);
            if (status === 'confirmed' && detail) setTxHash(detail);
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setTxHash(hash);
        setTxStatus('confirmed');
        setAmountInput('');
        setFormError(null);
        setDeclining(false);
        await refresh();
        await onSuccess?.();
      } catch (err) {
        if (isTransactionCancelled(err) || controller.signal.aborted) {
          setTxStatus('idle');
          return;
        }
        setTxStatus('error');
        setTxError(parseContractError(err));
      }
    },
    [address, onSuccess, refresh],
  );

  if (!isDisputed) return null;

  const handleProposeSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!address || disabled) return;

    const parsed = parseSettlementAmount(amountInput, decimals);
    if (parsed.amount === null) {
      setFormError(parsed.error);
      return;
    }
    if (parsed.amount > held) {
      setFormError(
        `Proposed amount exceeds held balance (${formatTokenAmount(held, decimals, symbol)}).`,
      );
      return;
    }

    setFormError(null);
    const exactAmount = parsed.amount;
    void runTx(() => buildProposeSettlementTx(escrow.id, address, exactAmount));
  };

  const handleAccept = () => {
    if (!address || !proposal || disabled) return;
    // Pass the exact proposed amount so a changed offer cannot be accepted by mistake.
    const exactAmount = proposal.freelancerAmount;
    void runTx(() => buildAcceptSettlementTx(escrow.id, address, exactAmount));
  };

  const handleWithdraw = () => {
    if (!address || !proposal || disabled) return;
    void runTx(() => buildWithdrawSettlementTx(escrow.id, address));
  };

  const proposerRole =
    proposal && proposal.proposer.toLowerCase() === escrow.client.toLowerCase()
      ? 'Client'
      : proposal &&
          proposal.proposer.toLowerCase() === escrow.freelancer.toLowerCase()
        ? 'Freelancer'
        : 'Party';

  const activeError = formError ?? (liveParse?.exceedsHeld ? liveParse.error : null);

  const renderProposeForm = (heading: string, onCancel?: () => void) => {
    const previewPayouts =
      liveParse && liveParse.amount !== null && !liveParse.exceedsHeld
        ? computeSettlementPayouts(held, liveParse.amount)
        : null;

    return (
      <form className="stack" onSubmit={handleProposeSubmit} noValidate>
        <p className="small muted">
          {heading} Held balance:{' '}
          <strong>{formatTokenAmount(held, decimals, symbol)}</strong>.
        </p>
        <div className="field">
          <label htmlFor={amountInputId} className="small">
            Freelancer payout ({symbol})
          </label>
          <input
            id={amountInputId}
            type="text"
            inputMode="decimal"
            className="input"
            value={amountInput}
            onChange={(event) => {
              setAmountInput(event.target.value);
              setFormError(null);
            }}
            placeholder={`0 to ${formatTokenAmount(held, decimals, symbol)}`}
            aria-label={`Freelancer payout (${symbol})`}
            disabled={disabled}
          />
        </div>

        {previewPayouts && (
          <dl
            className="resolve-preview"
            aria-live="polite"
            aria-label="Settlement payout preview"
          >
            <div>
              <dt>Freelancer receives</dt>
              <dd>{formatTokenAmount(previewPayouts.freelancer, decimals, symbol)}</dd>
            </div>
            <div>
              <dt>Client receives</dt>
              <dd>{formatTokenAmount(previewPayouts.client, decimals, symbol)}</dd>
            </div>
          </dl>
        )}

        {activeError && (
          <p role="alert" className="small alert alert-error">
            {activeError}
          </p>
        )}

        <div className="row">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={disabled}
          >
            Propose settlement
          </button>
          {onCancel && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={disabled}
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    );
  };

  return (
    <section
      className="settlement-panel onchain-section stack"
      aria-labelledby="settlement-panel-heading"
    >
      <h3 id="settlement-panel-heading">Settlement negotiation</h3>

      {loading ? (
        <p role="status" className="small muted">
          Loading settlement status…
        </p>
      ) : loadError ? (
        <div role="alert" className="alert alert-error small">
          {loadError}
        </div>
      ) : proposal ? (
        (() => {
          const payouts = computeSettlementPayouts(held, proposal.freelancerAmount);
          const createdLabel =
            proposal.createdAt > 0 ? formatProposalDate(proposal.createdAt) : '';

          return (
            <div className="stack">
              <p className="small muted">
                Pending proposal from <strong>{proposerRole}</strong>
                {createdLabel ? ` (${createdLabel})` : ''}. Held balance:{' '}
                <strong>{formatTokenAmount(held, decimals, symbol)}</strong>.
              </p>

              <dl
                className="resolve-preview"
                aria-label="Proposed settlement payouts"
              >
                <div>
                  <dt>Freelancer receives</dt>
                  <dd>{formatTokenAmount(payouts.freelancer, decimals, symbol)}</dd>
                </div>
                <div>
                  <dt>Client receives</dt>
                  <dd>{formatTokenAmount(payouts.client, decimals, symbol)}</dd>
                </div>
              </dl>

              {isProposer && (
                <div className="stack">
                  <p className="small muted">
                    Waiting for the counterparty to accept or decline your offer.
                  </p>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={disabled}
                      onClick={handleWithdraw}
                    >
                      Withdraw proposal
                    </button>
                  </div>
                </div>
              )}

              {isCounterparty && !declining && (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={disabled}
                    onClick={handleAccept}
                  >
                    Accept settlement
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={disabled}
                    onClick={() => {
                      setDeclining(true);
                      setFormError(null);
                    }}
                  >
                    Decline
                  </button>
                </div>
              )}

              {isCounterparty && declining && (
                <div className="notice stack">
                  <p className="small">
                    Offer declined. Submit a counter-proposal below to replace it
                    on-chain, or wait for an arbiter to resolve the dispute.
                  </p>
                  {renderProposeForm('Propose a counter-offer.', () => {
                    setDeclining(false);
                    setFormError(null);
                  })}
                </div>
              )}

              {!isParty && (
                <p className="notice small muted">
                  Read-only view: only the client or freelancer can respond to this
                  settlement proposal.
                </p>
              )}
            </div>
          );
        })()
      ) : isParty ? (
        renderProposeForm(
          'Propose a mutual split to resolve this dispute without an arbiter.',
        )
      ) : (
        <p className="notice small muted">
          No settlement proposal is pending. Only the client or freelancer can
          propose a settlement.
        </p>
      )}

      {txInFlight && (
        <p role="status" aria-live="polite" className="tx-progress small muted">
          {STATUS_LABELS[txStatus]}
        </p>
      )}
      {txStatus === 'confirmed' && (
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
      )}
      {txStatus === 'error' && (
        <p role="alert" className="alert alert-error tx-progress small">
          {txError ?? 'An error occurred.'}
        </p>
      )}
    </section>
  );
}
