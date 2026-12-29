import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import SettlementPanel from '../SettlementPanel';
import type { OnChainEscrow, SettlementProposal } from '@/lib/stellar/escrow';
import { escrowErrorMessage } from '@/lib/stellar/errors';
import { TransactionCancelledError } from '@/lib/stellar/transaction';

const {
  getSettlement,
  buildProposeSettlementTx,
  buildAcceptSettlementTx,
  buildWithdrawSettlementTx,
  simulateSignSubmit,
} = vi.hoisted(() => ({
  getSettlement: vi.fn(),
  buildProposeSettlementTx: vi.fn(),
  buildAcceptSettlementTx: vi.fn(),
  buildWithdrawSettlementTx: vi.fn(),
  simulateSignSubmit: vi.fn(),
}));

vi.mock('@/lib/stellar/escrow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/escrow')>();
  return {
    ...actual,
    getSettlement,
    buildProposeSettlementTx,
    buildAcceptSettlementTx,
    buildWithdrawSettlementTx,
  };
});

vi.mock('@/lib/stellar/submit', () => ({ simulateSignSubmit }));

const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const FREELANCER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV';
const THIRD_PARTY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB234';

const DISPUTED_ESCROW: OnChainEscrow = {
  id: 42,
  client: CLIENT,
  freelancer: FREELANCER,
  token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  totalAmount: 1_500_000_000n,    // 150 XLM
  fundedAmount: 1_200_000_000n,   // 120 XLM
  releasedAmount: 200_000_000n,   // 20 XLM released -> 100 XLM held
  status: 'Disputed',
  milestones: [
    { title: 'Phase 1', amount: 200_000_000n, released: true },
    { title: 'Phase 2', amount: 1_000_000_000n, released: false },
  ],
};

const PROPOSAL_BY_CLIENT: SettlementProposal = {
  proposer: CLIENT,
  freelancerAmount: 375_000_001n, // 37.5000001 XLM -> client receives 62.4999999 XLM
  createdAt: 1_770_000_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  getSettlement.mockResolvedValue(null);
  buildProposeSettlementTx.mockResolvedValue({ xdr: 'propose-xdr', networkPassphrase: 'Test' });
  buildAcceptSettlementTx.mockResolvedValue({ xdr: 'accept-xdr', networkPassphrase: 'Test' });
  buildWithdrawSettlementTx.mockResolvedValue({ xdr: 'withdraw-xdr', networkPassphrase: 'Test' });
  simulateSignSubmit.mockResolvedValue('txhash_settlement_123');
});

describe('SettlementPanel', () => {
  it('renders nothing and skips reading when the escrow is not Disputed', () => {
    const { container } = render(
      <SettlementPanel
        escrow={{ ...DISPUTED_ESCROW, status: 'Funded' }}
        address={CLIENT}
      />,
    );
    expect(container.firstChild).toBeNull();
    expect(getSettlement).not.toHaveBeenCalled();
  });

  describe('proposing a settlement', () => {
    it('previews freelancer and client payouts and submits propose_settlement', async () => {
      const onSuccess = vi.fn();
      render(
        <SettlementPanel
          escrow={DISPUTED_ESCROW}
          address={CLIENT}
          onSuccess={onSuccess}
        />,
      );

      const input = await screen.findByLabelText(/freelancer payout/i);
      expect(getSettlement).toHaveBeenCalledWith(42);

      fireEvent.change(input, { target: { value: '60' } });

      // Both resulting payouts are shown before signing.
      const preview = screen.getByLabelText(/settlement payout preview/i);
      expect(preview).toHaveTextContent('Freelancer receives');
      expect(preview).toHaveTextContent('60 XLM');
      expect(preview).toHaveTextContent('Client receives');
      expect(preview).toHaveTextContent('40 XLM');

      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      await waitFor(() =>
        expect(buildProposeSettlementTx).toHaveBeenCalledWith(
          42,
          CLIENT,
          600_000_000n,
        ),
      );
      expect(simulateSignSubmit).toHaveBeenCalledWith(
        'propose-xdr',
        CLIENT,
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    });

    it('uses parseTokenAmount with custom token decimals and symbol', async () => {
      const usdcEscrow: OnChainEscrow = {
        ...DISPUTED_ESCROW,
        fundedAmount: 100_000_000n, // 100 USDC (6 decimals)
        releasedAmount: 0n,
      };
      render(
        <SettlementPanel
          escrow={usdcEscrow}
          address={FREELANCER}
          decimals={6}
          symbol="USDC"
        />,
      );

      const input = await screen.findByLabelText(/freelancer payout \(USDC\)/i);
      fireEvent.change(input, { target: { value: '25.5' } });

      const preview = screen.getByLabelText(/settlement payout preview/i);
      expect(preview).toHaveTextContent('25.5 USDC');
      expect(preview).toHaveTextContent('74.5 USDC');

      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      await waitFor(() =>
        expect(buildProposeSettlementTx).toHaveBeenCalledWith(
          42,
          FREELANCER,
          25_500_000n,
        ),
      );
    });

    it('allows proposing 0 (full refund to client)', async () => {
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />);

      const input = await screen.findByLabelText(/freelancer payout/i);
      fireEvent.change(input, { target: { value: '0' } });

      const preview = screen.getByLabelText(/settlement payout preview/i);
      expect(preview).toHaveTextContent('0 XLM');
      expect(preview).toHaveTextContent('100 XLM');

      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      await waitFor(() =>
        expect(buildProposeSettlementTx).toHaveBeenCalledWith(42, CLIENT, 0n),
      );
    });

    it('rejects proposals above the held balance before signing', async () => {
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />);

      const input = await screen.findByLabelText(/freelancer payout/i);
      fireEvent.change(input, { target: { value: '100.0000001' } });

      expect(screen.getByRole('alert')).toHaveTextContent(/exceeds held balance/i);

      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      expect(buildProposeSettlementTx).not.toHaveBeenCalled();
      expect(simulateSignSubmit).not.toHaveBeenCalled();
    });

    it('rejects malformed or over-precision amounts before signing', async () => {
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />);

      const input = await screen.findByLabelText(/freelancer payout/i);
      fireEvent.change(input, { target: { value: '1.12345678' } });
      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      expect(screen.getByRole('alert')).toHaveTextContent(/too many decimal places/i);
      expect(buildProposeSettlementTx).not.toHaveBeenCalled();
      expect(simulateSignSubmit).not.toHaveBeenCalled();
    });
  });

  describe('proposer view', () => {
    beforeEach(() => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
    });

    it('shows proposed payouts and withdraw control only, and submits withdraw_settlement', async () => {
      const onSuccess = vi.fn();
      render(
        <SettlementPanel
          escrow={DISPUTED_ESCROW}
          address={CLIENT}
          onSuccess={onSuccess}
        />,
      );

      const payouts = await screen.findByLabelText(/proposed settlement payouts/i);
      expect(payouts).toHaveTextContent('37.5000001 XLM');
      expect(payouts).toHaveTextContent('62.4999999 XLM');

      expect(
        screen.getByRole('button', { name: /withdraw proposal/i }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /accept settlement/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /decline/i }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /withdraw proposal/i }));

      await waitFor(() =>
        expect(buildWithdrawSettlementTx).toHaveBeenCalledWith(42, CLIENT),
      );
      expect(simulateSignSubmit).toHaveBeenCalledWith(
        'withdraw-xdr',
        CLIENT,
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    });
  });

  describe('counterparty view', () => {
    beforeEach(() => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
    });

    it('shows payouts with accept and decline, and passes the exact proposed amount on accept', async () => {
      const onSuccess = vi.fn();
      render(
        <SettlementPanel
          escrow={DISPUTED_ESCROW}
          address={FREELANCER}
          onSuccess={onSuccess}
        />,
      );

      const payouts = await screen.findByLabelText(/proposed settlement payouts/i);
      expect(payouts).toHaveTextContent('37.5000001 XLM');
      expect(payouts).toHaveTextContent('62.4999999 XLM');

      expect(
        screen.getByRole('button', { name: /accept settlement/i }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /decline/i })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /withdraw proposal/i }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /accept settlement/i }));

      await waitFor(() =>
        expect(buildAcceptSettlementTx).toHaveBeenCalledWith(
          42,
          FREELANCER,
          375_000_001n,
        ),
      );
      expect(simulateSignSubmit).toHaveBeenCalledWith(
        'accept-xdr',
        FREELANCER,
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    });

    it('lets the counterparty decline and submit a counter-proposal', async () => {
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={FREELANCER} />);

      fireEvent.click(await screen.findByRole('button', { name: /decline/i }));

      expect(screen.getByText(/offer declined/i)).toBeInTheDocument();
      expect(buildAcceptSettlementTx).not.toHaveBeenCalled();

      const input = screen.getByLabelText(/freelancer payout/i);
      fireEvent.change(input, { target: { value: '70' } });
      fireEvent.click(screen.getByRole('button', { name: /propose settlement/i }));

      await waitFor(() =>
        expect(buildProposeSettlementTx).toHaveBeenCalledWith(
          42,
          FREELANCER,
          700_000_000n,
        ),
      );
    });
  });

  describe('third-party view', () => {
    it('shows pending proposal payouts read-only with no action controls', async () => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={THIRD_PARTY} />);

      const payouts = await screen.findByLabelText(/proposed settlement payouts/i);
      expect(payouts).toHaveTextContent('37.5000001 XLM');
      expect(payouts).toHaveTextContent('62.4999999 XLM');
      expect(screen.getByText(/read-only view/i)).toBeInTheDocument();

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('shows read-only notice and no controls when disconnected and no proposal exists', async () => {
      getSettlement.mockResolvedValue(null);
      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={null} />);

      expect(
        await screen.findByText(/no settlement proposal is pending/i),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  describe('contract error mapping', () => {
    it('maps SettlementMismatch (#48) through src/lib/stellar/errors.ts', async () => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
      simulateSignSubmit.mockRejectedValue(
        new Error('HostError: Error(Contract, #48)'),
      );

      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={FREELANCER} />);

      fireEvent.click(
        await screen.findByRole('button', { name: /accept settlement/i }),
      );

      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          escrowErrorMessage(48)!,
        ),
      );
    });

    it('maps Unauthorized (#3) through src/lib/stellar/errors.ts on withdraw', async () => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
      simulateSignSubmit.mockRejectedValue(
        new Error('HostError: Error(Contract, #3)'),
      );

      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />);

      fireEvent.click(
        await screen.findByRole('button', { name: /withdraw proposal/i }),
      );

      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          escrowErrorMessage(3)!,
        ),
      );
    });

    it('maps load errors through src/lib/stellar/errors.ts', async () => {
      getSettlement.mockRejectedValue(new Error('HostError: Error(Contract, #5)'));

      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />);

      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          escrowErrorMessage(5)!,
        ),
      );
    });

    it('clears progress quietly when the user cancels signing in their wallet', async () => {
      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
      simulateSignSubmit.mockRejectedValue(new TransactionCancelledError());

      render(<SettlementPanel escrow={DISPUTED_ESCROW} address={FREELANCER} />);

      fireEvent.click(
        await screen.findByRole('button', { name: /accept settlement/i }),
      );

      await waitFor(() => expect(simulateSignSubmit).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('has no axe violations in propose and counterparty review views', async () => {
      const { container: proposeContainer } = render(
        <SettlementPanel escrow={DISPUTED_ESCROW} address={CLIENT} />,
      );
      await screen.findByLabelText(/freelancer payout/i);
      expect(await axe(proposeContainer)).toHaveNoViolations();

      getSettlement.mockResolvedValue(PROPOSAL_BY_CLIENT);
      const { container: reviewContainer } = render(
        <SettlementPanel escrow={DISPUTED_ESCROW} address={FREELANCER} />,
      );
      await screen.findByRole('button', { name: /accept settlement/i });
      expect(await axe(reviewContainer)).toHaveNoViolations();
    });
  });
});
