'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OnChainEscrow, OnChainChangeOrder } from '@/lib/stellar/escrow';
import {
  buildAcceptChangeOrderTx,
  buildProposeChangeOrderTx,
  buildRejectChangeOrderTx,
  getChangeOrder,
  formatStroops,
} from '@/lib/stellar/escrow';
import { simulateSignSubmit, type TxStatus } from '@/lib/stellar/submit';
import { isTransactionCancelled } from '@/lib/stellar/transaction';
import { parseContractError } from '@/lib/stellar/errors';
import { changeOrderDelta } from '@/lib/changeOrder';

type Props = {
  escrow: OnChainEscrow;
  address: string | null;
  isBusy?: boolean;
  onSuccess: () => void | Promise<void>;
};

function parseXlm(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) throw new Error('Enter a valid non-negative amount.');
  const [whole, fraction = ''] = trimmed.split('.');
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, '0') || '0');
}

function formatDelta(value: bigint): string {
  return `${value > 0n ? '+' : ''}${formatStroops(value)} XLM`;
}

export default function ChangeOrderPanel({ escrow, address, isBusy = false, onSuccess }: Props) {
  const [order, setOrder] = useState<OnChainChangeOrder | null>(null);
  const [amounts, setAmounts] = useState<string[]>(() => escrow.milestones.map((m) => formatStroops(m.amount)));
  const [loading, setLoading] = useState(true);
  const [txStatus, setTxStatus] = useState<TxStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  const isParty = Boolean(address) &&
    (address!.toLowerCase() === escrow.client.toLowerCase() || address!.toLowerCase() === escrow.freelancer.toLowerCase());
  const isProposer = Boolean(order && address && order.proposer.toLowerCase() === address.toLowerCase());
  const isCounterparty = Boolean(order && address && order.proposer.toLowerCase() !== address.toLowerCase());

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getChangeOrder(escrow.id);
      setOrder(next);
      if (!next) setAmounts(escrow.milestones.map((m) => formatStroops(m.amount)));
    } catch (err) {
      setError(parseContractError(err));
    } finally {
      setLoading(false);
    }
  }, [escrow.id, escrow.milestones]);

  useEffect(() => { void refresh(); }, [refresh]);

  const proposedAmounts = useMemo(() => {
    try { return amounts.map(parseXlm); } catch { return null; }
  }, [amounts]);
  const delta = useMemo(() => {
    if (!proposedAmounts) return null;
    try { return changeOrderDelta(escrow.milestones, proposedAmounts); } catch { return null; }
  }, [escrow.milestones, proposedAmounts]);

  const runTx = async (builder: () => Promise<{ xdr: string }>) => {
    if (!address) return;
    setError(null);
    try {
      const { xdr } = await builder();
      await simulateSignSubmit(xdr, address, setTxStatus);
      setTxStatus('confirmed');
      await refresh();
      await onSuccess();
    } catch (err) {
      if (isTransactionCancelled(err)) return;
      setTxStatus('error');
      setError(parseContractError(err));
    }
  };

  if (!isParty || loading) return null;

  if (order && isProposer) {
    return (
      <section className="change-order-panel onchain-section stack" aria-label="Pending change order">
        <h3>Pending change order</h3>
        <p className="small muted">Your proposal is waiting for the counterparty to review it.</p>
        <ChangeOrderComparison current={escrow} proposed={order.amounts} />
        {error && <p role="alert" className="small alert alert-error">{error}</p>}
      </section>
    );
  }

  if (order && isCounterparty) {
    return (
      <section className="change-order-panel onchain-section stack" aria-label="Review milestone change order">
        <h3>Review milestone change order</h3>
        <ChangeOrderComparison current={escrow} proposed={order.amounts} />
        <p className="small"><strong>Funding change:</strong> {formatDelta(changeOrderDelta(escrow.milestones, order.amounts).totalDelta)}</p>
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={isBusy || txStatus === 'submitting'} onClick={() => void runTx(() => buildAcceptChangeOrderTx(escrow.id, address!))}>Accept change order</button>
          <button type="button" className="btn btn-secondary" disabled={isBusy || txStatus === 'submitting'} onClick={() => void runTx(() => buildRejectChangeOrderTx(escrow.id, address!))}>Reject change order</button>
        </div>
        {error && <p role="alert" className="small alert alert-error">{error}</p>}
      </section>
    );
  }

  if (escrow.status !== 'Created' && escrow.status !== 'Funded') return null;
  const editable = escrow.milestones.some((m) => !m.released);
  if (!editable) return null;
  return (
    <section className="change-order-panel onchain-section stack" aria-label="Propose milestone change order">
      <h3>Propose milestone change order</h3>
      <p className="small muted">Update unreleased milestone amounts. Released milestones are locked.</p>
      <div className="change-order-editor">
        {escrow.milestones.map((milestone, index) => (
          <label key={index}>
            {milestone.title || `Milestone ${index + 1}`} ({milestone.released ? 'released' : 'editable'})
            <input
              aria-label={`Proposed amount for milestone ${index + 1}`}
              className="input"
              inputMode="decimal"
              value={amounts[index]}
              disabled={milestone.released || isBusy || txStatus === 'submitting'}
              onChange={(event) => setAmounts((current) => current.map((value, i) => i === index ? event.target.value : value))}
            />
          </label>
        ))}
      </div>
      {delta && <p className="small"><strong>Funding change:</strong> {formatDelta(delta.totalDelta)}</p>}
      <button
        type="button"
        className="btn btn-primary"
        disabled={!delta || isBusy || txStatus === 'submitting'}
        onClick={() => delta && void runTx(() => buildProposeChangeOrderTx(escrow.id, delta.perMilestone.map((item) => item.proposed), address!))}
      >
        Propose change order
      </button>
      {error && <p role="alert" className="small alert alert-error">{error}</p>}
    </section>
  );
}

function ChangeOrderComparison({ current, proposed }: { current: OnChainEscrow; proposed: readonly bigint[] }) {
  return (
    <div className="change-order-comparison" role="table" aria-label="Change order comparison">
      <div className="change-order-comparison-head" role="row"><span>Milestone</span><span>Current</span><span>Proposed</span></div>
      {current.milestones.map((milestone, index) => (
        <div key={index} role="row" className="change-order-comparison-row">
          <span>{milestone.title || `Milestone ${index + 1}`}{milestone.released ? ' (released)' : ''}</span>
          <span>{formatStroops(milestone.amount)} XLM</span>
          <span>{formatStroops(proposed[index])} XLM</span>
        </div>
      ))}
    </div>
  );
}
