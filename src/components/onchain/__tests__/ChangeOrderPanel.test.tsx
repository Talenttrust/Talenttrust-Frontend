import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ChangeOrderPanel from '../ChangeOrderPanel';
import type { OnChainEscrow } from '@/lib/stellar/escrow';

const { getChangeOrder, buildProposeChangeOrderTx, buildAcceptChangeOrderTx, buildRejectChangeOrderTx, simulateSignSubmit } = vi.hoisted(() => ({
  getChangeOrder: vi.fn(),
  buildProposeChangeOrderTx: vi.fn(),
  buildAcceptChangeOrderTx: vi.fn(),
  buildRejectChangeOrderTx: vi.fn(),
  simulateSignSubmit: vi.fn(),
}));

vi.mock('@/lib/stellar/escrow', () => ({
  formatStroops: (value: bigint) => {
    const whole = value / 10_000_000n;
    const fraction = (value % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : `${whole}`;
  },
  getChangeOrder,
  buildProposeChangeOrderTx,
  buildAcceptChangeOrderTx,
  buildRejectChangeOrderTx,
}));
vi.mock('@/lib/stellar/submit', () => ({ simulateSignSubmit }));

const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const FREELANCER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV';
const escrow: OnChainEscrow = {
  id: 7,
  client: CLIENT,
  freelancer: FREELANCER,
  token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  totalAmount: 300n,
  fundedAmount: 300n,
  releasedAmount: 100n,
  status: 'Funded',
  milestones: [
    { title: 'Done', amount: 100n, released: true },
    { title: 'Build', amount: 200n, released: false },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  getChangeOrder.mockResolvedValue(null);
  simulateSignSubmit.mockResolvedValue('hash');
  buildProposeChangeOrderTx.mockResolvedValue({ xdr: 'proposal' });
  buildAcceptChangeOrderTx.mockResolvedValue({ xdr: 'accept' });
  buildRejectChangeOrderTx.mockResolvedValue({ xdr: 'reject' });
});

describe('ChangeOrderPanel', () => {
  it('locks released milestones and proposes a full vector', async () => {
    render(<ChangeOrderPanel escrow={escrow} address={CLIENT} onSuccess={vi.fn()} />);
    const locked = await screen.findByLabelText(/proposed amount for milestone 1/i);
    expect(locked).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/proposed amount for milestone 2/i), { target: { value: '0.00002' } });
    fireEvent.click(screen.getByRole('button', { name: /propose change order/i }));
    await waitFor(() => expect(buildProposeChangeOrderTx).toHaveBeenCalledWith(7, [100n, 200n], CLIENT));
  });

  it('shows the counterparty side-by-side review with accept and reject', async () => {
    getChangeOrder.mockResolvedValue({ proposer: CLIENT, amounts: [100n, 250n] });
    render(<ChangeOrderPanel escrow={escrow} address={FREELANCER} onSuccess={vi.fn()} />);
    expect(await screen.findByText(/review milestone change order/i)).toBeInTheDocument();
    expect(screen.getByText(/current/i)).toBeInTheDocument();
    expect(screen.getByText(/proposed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /accept change order/i }));
    await waitFor(() => expect(buildAcceptChangeOrderTx).toHaveBeenCalledWith(7, FREELANCER));
  });
});
