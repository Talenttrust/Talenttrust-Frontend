import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import OnChainEscrowActions from '../OnChainEscrowActions';
import * as escrowLib from '@/lib/stellar/escrow';
import * as submitLib from '@/lib/stellar/submit';
import { useWallet } from '@/components/wallet/WalletProvider';
import { escrowErrorMessage } from '@/lib/stellar/errors';
import { useIsArbiter } from '@/lib/stellar/useIsArbiter';

const rpcMock = vi.hoisted(() => ({ simulateContractCallFor: vi.fn() }));

vi.mock('@/lib/stellar/rpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/rpc')>();
  return { ...actual, simulateContractCallFor: rpcMock.simulateContractCallFor };
});

vi.mock('@/components/wallet/WalletProvider');
vi.mock('@/lib/stellar/useIsArbiter', () => ({ useIsArbiter: vi.fn(() => false) }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockUseWallet = useWallet as unknown as ReturnType<typeof vi.fn>;
const mockUseIsArbiter = vi.mocked(useIsArbiter);

const CLIENT = 'GCLIENT111';
const FREELANCER = 'GFREELANCER111';

const BASE_ESCROW: escrowLib.OnChainEscrow = {
  id: 1,
  client: CLIENT,
  freelancer: FREELANCER,
  token: 'GTOKEN',
  totalAmount: 100_000_000n,
  fundedAmount: 0n,
  releasedAmount: 0n,
  status: 'Created',
  milestones: [{ title: 'Design', amount: 50_000_000n, released: false }],
};

function wallet(address: string | null = CLIENT) {
  mockUseWallet.mockReturnValue({
    address,
    isConnecting: false,
    error: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  mockUseIsArbiter.mockReturnValue(false);
  // Default to a pending check; TTL tests override with a resolved value.
  vi.spyOn(escrowLib, 'getEscrowStorageTtl').mockReturnValue(new Promise(() => {}));
  wallet();
  // Default: no deadlines published; individual suites override per test.
  vi.spyOn(escrowLib, 'getMilestoneDues').mockResolvedValue([]);
});

// ── Loading / error ───────────────────────────────────────────────────────────

describe('loading and error states', () => {
  it('shows loading state initially', () => {
    vi.spyOn(escrowLib, 'getContract').mockReturnValue(new Promise(() => {}));
    render(<OnChainEscrowActions id={1} />);
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
  });

  it('shows alert when contract load fails', async () => {
    vi.spyOn(escrowLib, 'getContract').mockRejectedValue(new Error('ContractNotFound'));
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(5)!)
    );
  });

  it('shows a field-specific decode error instead of a blank contract', async () => {
    vi.spyOn(escrowLib, 'getContract').mockRejectedValue(
      new escrowLib.EscrowDecodeError('total_amount', 'string')
    );
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('total_amount')
    );
  });

  it('shows an accessible warning when the escrow storage TTL is low', async () => {
    vi.spyOn(escrowLib, 'getEscrowStorageTtl').mockResolvedValue({
      state: 'warning',
      key: 'current',
      liveUntilLedgerSeq: 101_000,
      latestLedger: 100_000,
      remainingLedgers: 1_000,
      remainingDays: 0.0579,
      detail: 'Escrow storage TTL: 1000 ledgers left (~0.1 days)',
    });
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...BASE_ESCROW });

    render(<OnChainEscrowActions id={1} />);

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/storage expires in 1000 ledgers/i),
    );
  });

  it('shows an error when the escrow storage entry is archived', async () => {
    vi.spyOn(escrowLib, 'getEscrowStorageTtl').mockResolvedValue({
      state: 'archived',
      detail: 'Escrow storage entry is archived or missing',
    });
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...BASE_ESCROW });

    render(<OnChainEscrowActions id={1} />);

    await waitFor(() =>
      expect(screen.getByTestId('storage-ttl-archived')).toHaveTextContent(/archived or missing/i),
    );
  });
});

// ── Success path ──────────────────────────────────────────────────────────────

describe('success path', () => {
  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...BASE_ESCROW });
    vi.spyOn(escrowLib, 'buildDepositTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhash123');
  });

  it('renders contract info after load', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => expect(screen.getByText('Contract #1')).toBeInTheDocument());
    expect(screen.getByText('Created')).toBeInTheDocument();
  });

  it('shows Fund button for client on Created', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /fund contract/i })).toBeInTheDocument()
    );
  });

  it('shows Cancel button for client', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /cancel contract/i })).toBeInTheDocument()
    );
  });

  it('shows read-only note for freelancer (sees submit actions instead)', async () => {
    wallet(FREELANCER);
    render(<OnChainEscrowActions id={1} />);
    // Freelancer is a participant, not read-only — no read-only notice shown
    await waitFor(() =>
      expect(screen.queryByText(/only the client can take actions/i)).not.toBeInTheDocument()
    );
  });

  it('shows read-only note for anonymous visitor', async () => {
    wallet(null);
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByText(/viewing this contract in read-only mode/i)).toBeInTheDocument()
    );
  });

  it('executes deposit and shows Confirmed', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /fund contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));

    // Verification affordance: full counterparty address is exposed in the dialog.
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Fund contract?');
    expect(dialog).toHaveTextContent(FREELANCER);
    // The dialog contains its own Show full address toggle.
    const { getByRole: withinDialog } = within(dialog);
    expect(withinDialog('button', { name: /show full address/i })).toBeInTheDocument();

    fireEvent.click(withinDialog('button', { name: /confirm fund/i }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i)
    );
    expect(submitLib.simulateSignSubmit).toHaveBeenCalled();
  });
});

// ── Cancel flow ───────────────────────────────────────────────────────────────

describe('cancel flow', () => {
  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...BASE_ESCROW });
    vi.spyOn(escrowLib, 'buildCancelTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhash456');
  });

  it('opens cancel dialog with refund info', async () => {
    render(
      <ConfirmProvider>
        <OnChainEscrowActions id={1} />
      </ConfirmProvider>
    );
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    // ConfirmDialog uses a native <dialog> with role="dialog"
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /cancel contract/i })).toBeInTheDocument();
    // Refund amount should be shown
    expect(screen.getByText(/will be refunded/)).toBeInTheDocument();
  });

  it('closes dialog on Go back', async () => {
    render(
      <ConfirmProvider>
        <OnChainEscrowActions id={1} />
      </ConfirmProvider>
    );
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes dialog on Escape', async () => {
    render(
      <ConfirmProvider>
        <OnChainEscrowActions id={1} />
      </ConfirmProvider>
    );
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('submits cancel on Confirm cancel and returns focus to cancel button', async () => {
    render(
      <ConfirmProvider>
        <OnChainEscrowActions id={1} />
      </ConfirmProvider>
    );
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    // Track focused element before confirming
    const trigger = screen.getByRole('button', { name: /cancel contract/i });
    const initiallyFocused = document.activeElement;
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));
    await waitFor(() => expect(submitLib.simulateSignSubmit).toHaveBeenCalled());
    // Focus should return to the cancel button after the dialog closes
    expect(document.activeElement).toBe(trigger);
  });
});

// ── Failure states ────────────────────────────────────────────────────────────

describe('failure states', () => {
  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...BASE_ESCROW });
    vi.spyOn(escrowLib, 'buildDepositTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
  });

  async function clickFundAndConfirm() {
    await waitFor(() => screen.getByRole('button', { name: /fund contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
    // The fund dialog shows the counterparty before any RPC is called.
    await waitFor(() => screen.getByRole('alertdialog'));
    fireEvent.click(screen.getByRole('button', { name: /confirm fund/i }));
  }

  it('shows error for InvalidStatus (code 10)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('InvalidStatus'));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(10)!)
    );
  });

  it('shows error for MilestoneAlreadyReleased (code 12)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('MilestoneAlreadyReleased'));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(12)!)
    );
  });

  it('shows error for InsufficientFunds (code 13)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('InsufficientFunds'));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(13)!)
    );
  });

  it('shows error on wallet rejection', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('Transaction cancelled by user.'));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Signature rejected: you cancelled the request in your wallet.')
    );
  });

  it('shows error on RPC timeout', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('RPC timeout'));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('RPC timeout')
    );
  });

  it.each([
    'Error(Contract, #3)',
    'Unauthorized',
    escrowErrorMessage(3)!,
  ])('shows the shared message for %s', async (message) => {
    vi.spyOn(submitLib, 'simulateSignSubmit').mockRejectedValue(new Error(message));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(3)!),
    );
  });

  it('keeps a formatted escrow-funds error instead of treating it as an XLM fee error', async () => {
    vi.spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error(escrowErrorMessage(13)));
    render(<OnChainEscrowActions id={1} />);
    await clickFundAndConfirm();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(13)!),
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('Friendbot');
  });

  it('shows error for zero deposit amount', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('spinbutton', { name: /deposit amount/i }));
    const input = screen.getByRole('spinbutton', { name: /deposit amount/i });
    fireEvent.change(input, { target: { value: '0' } });
    await waitFor(() => expect(input).toHaveValue(0));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid amount/i);
  });

  it('shows error when deposit exceeds remaining', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('spinbutton', { name: /deposit amount/i }));
    const input = screen.getByRole('spinbutton', { name: /deposit amount/i });
    fireEvent.change(input, { target: { value: '999' } });
    await waitFor(() => expect(input).toHaveValue(999));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/exceeds remaining/i);
  });
});

// ── Funded escrow with milestones ─────────────────────────────────────────────

describe('Funded escrow with milestones', () => {
  const FUNDED: escrowLib.OnChainEscrow = {
    ...BASE_ESCROW,
    status: 'Funded',
    fundedAmount: 100_000_000n,
    milestones: [
      { title: 'Design', amount: 50_000_000n, released: false },
      { title: 'Dev', amount: 50_000_000n, released: true },
    ],
  };

  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...FUNDED });
    vi.spyOn(escrowLib, 'buildReleaseTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhash789');
  });

  it('shows Release for unreleased milestone', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /release milestone 1/i })).toBeInTheDocument()
    );
  });

  it('does not show Release for already-released milestone', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByText('Milestones'));
    expect(
      screen.queryByRole('button', { name: /release milestone 2/i })
    ).not.toBeInTheDocument();
  });

  it('executes release and shows Confirmed', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /release milestone 1/i }));
    fireEvent.click(screen.getByRole('button', { name: /release milestone 1/i }));

    // Release confirmation shows the counterparty address.
    await waitFor(() => screen.getByRole('alertdialog'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Release milestone 1?');
    fireEvent.click(screen.getByRole('button', { name: /confirm release/i }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i)
    );
  });
});


// ── Due dates and overdue reclaim ────────────────────────────────────────────

describe('due dates and overdue reclaim', () => {
  // The component derives badges and guards from the real clock, so the
  // fixtures are anchored to the test's own wall-clock time.
  const NOW_S = Math.floor(Date.now() / 1000);
  const OVERDUE = NOW_S - 86_400;      // a day in the past, whatever the wall clock
  const UPCOMING = NOW_S + 30 * 86_400; // a month out

  const DUE_ESCROW: escrowLib.OnChainEscrow = {
    ...BASE_ESCROW,
    status: 'Funded',
    fundedAmount: 100_000_000n,
    milestones: [
      { title: 'Design', amount: 50_000_000n, released: false },
      { title: 'Build', amount: 50_000_000n, released: false },
    ],
  };

  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...DUE_ESCROW });
    vi.spyOn(escrowLib, 'getMilestoneDues').mockResolvedValue([OVERDUE, UPCOMING]);
    vi.spyOn(escrowLib, 'buildSetMilestoneDueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(escrowLib, 'buildReclaimOverdueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhashDue1');
  });

  async function renderLoaded() {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => expect(screen.getByText('Milestones')).toBeInTheDocument());
  }

  it('shows an overdue badge for the overdue milestone and a due chip for the upcoming one', async () => {
    await renderLoaded();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Due .+ UTC \(in /i).length).toBeGreaterThan(0);
  });

  it('shows the all-or-nothing due-date editor for the client', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /save due dates/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 1: design/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 2: build/i),
    ).toBeInTheDocument();
  });

  it('hides the editor for the freelancer while still showing badges', async () => {
    wallet(FREELANCER);
    await renderLoaded();
    expect(
      screen.queryByRole('button', { name: /save due dates/i }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
  });

  it('saves the full due-date vector in one transaction', async () => {
    await renderLoaded();
    fireEvent.change(screen.getByLabelText(/due date for milestone 1: design/i), {
      target: { value: '2026-06-01T12:00' },
    });
    fireEvent.change(screen.getByLabelText(/due date for milestone 2: build/i), {
      target: { value: '2026-06-30T09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save due dates/i }));

    await waitFor(() =>
      expect(escrowLib.buildSetMilestoneDueTx).toHaveBeenCalledTimes(1),
    );
    const [id, dues, source] = vi.mocked(escrowLib.buildSetMilestoneDueTx).mock
      .calls[0];
    expect(id).toBe(1);
    expect(source).toBe(CLIENT);
    expect(dues).toHaveLength(2);
    expect(dues[0]).toBe(Math.floor(new Date('2026-06-01T12:00').getTime() / 1000));
    expect(dues[1]).toBe(Math.floor(new Date('2026-06-30T09:00').getTime() / 1000));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
  });

  it('offers Reclaim only for the overdue unreleased milestone, behind a confirm step', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /reclaim overdue milestone 2/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /reclaim overdue milestone 1/i }),
    ).toBeInTheDocument();
    // Nothing is submitted before the user confirms.
    expect(submitLib.simulateSignSubmit).not.toHaveBeenCalled();
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('dismisses the reclaim dialog on Go back without submitting', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    );
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('submits the reclaim transaction after confirmation and reloads dues', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm reclaim/i }));

    await waitFor(() =>
      expect(escrowLib.buildReclaimOverdueTx).toHaveBeenCalledWith(1, 0, CLIENT),
    );
    expect(submitLib.simulateSignSubmit).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
    // The post-transaction reload refreshes the deadlines as well.
    expect(escrowLib.getMilestoneDues).toHaveBeenCalled();
  });

  it('shows no reclaim button and no badges when no deadlines are published', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockResolvedValue([]);
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /reclaim/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Due .+ UTC/i)).not.toBeInTheDocument();
  });

  it('keeps rendering milestones when the deadline read fails', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockRejectedValue(
      new Error('get_milestone_due failed'),
    );
    await renderLoaded();
    expect(screen.getByText('Design')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});


// ── Due dates and overdue reclaim ────────────────────────────────────────────

describe('due dates and overdue reclaim', () => {
  // The component derives badges and guards from the real clock, so the
  // fixtures are anchored to the test's own wall-clock time.
  const NOW_S = Math.floor(Date.now() / 1000);
  const OVERDUE = NOW_S - 86_400;      // a day in the past, whatever the wall clock
  const UPCOMING = NOW_S + 30 * 86_400; // a month out

  const DUE_ESCROW: escrowLib.OnChainEscrow = {
    ...BASE_ESCROW,
    status: 'Funded',
    fundedAmount: 100_000_000n,
    milestones: [
      { title: 'Design', amount: 50_000_000n, released: false },
      { title: 'Build', amount: 50_000_000n, released: false },
    ],
  };

  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...DUE_ESCROW });
    vi.spyOn(escrowLib, 'getMilestoneDues').mockResolvedValue([OVERDUE, UPCOMING]);
    vi.spyOn(escrowLib, 'buildSetMilestoneDueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(escrowLib, 'buildReclaimOverdueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhashDue1');
  });

  async function renderLoaded() {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => expect(screen.getByText('Milestones')).toBeInTheDocument());
  }

  it('shows an overdue badge for the overdue milestone and a due chip for the upcoming one', async () => {
    await renderLoaded();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Due .+ UTC \(in /i).length).toBeGreaterThan(0);
  });

  it('shows the all-or-nothing due-date editor for the client', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /save due dates/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 1: design/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 2: build/i),
    ).toBeInTheDocument();
  });

  it('hides the editor for the freelancer while still showing badges', async () => {
    wallet(FREELANCER);
    await renderLoaded();
    expect(
      screen.queryByRole('button', { name: /save due dates/i }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
  });

  it('saves the full due-date vector in one transaction', async () => {
    await renderLoaded();
    fireEvent.change(screen.getByLabelText(/due date for milestone 1: design/i), {
      target: { value: '2026-06-01T12:00' },
    });
    fireEvent.change(screen.getByLabelText(/due date for milestone 2: build/i), {
      target: { value: '2026-06-30T09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save due dates/i }));

    await waitFor(() =>
      expect(escrowLib.buildSetMilestoneDueTx).toHaveBeenCalledTimes(1),
    );
    const [id, dues, source] = vi.mocked(escrowLib.buildSetMilestoneDueTx).mock
      .calls[0];
    expect(id).toBe(1);
    expect(source).toBe(CLIENT);
    expect(dues).toHaveLength(2);
    expect(dues[0]).toBe(Math.floor(new Date('2026-06-01T12:00').getTime() / 1000));
    expect(dues[1]).toBe(Math.floor(new Date('2026-06-30T09:00').getTime() / 1000));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
  });

  it('offers Reclaim only for the overdue unreleased milestone, behind a confirm step', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /reclaim overdue milestone 2/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /reclaim overdue milestone 1/i }),
    ).toBeInTheDocument();
    // Nothing is submitted before the user confirms.
    expect(submitLib.simulateSignSubmit).not.toHaveBeenCalled();
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('dismisses the reclaim dialog on Go back without submitting', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    );
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('submits the reclaim transaction after confirmation and reloads dues', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm reclaim/i }));
    await waitFor(() =>
      expect(escrowLib.buildReclaimOverdueTx).toHaveBeenCalledWith(1, 0, CLIENT),
    );
    expect(submitLib.simulateSignSubmit).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
    // The post-transaction reload refreshes the deadlines as well.
    expect(escrowLib.getMilestoneDues).toHaveBeenCalled();
  });

  it('shows no reclaim button and no badges when no deadlines are published', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockResolvedValue([]);
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /reclaim/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Due .+ UTC/i)).not.toBeInTheDocument();
  });

  it('keeps rendering milestones when the deadline read fails', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockRejectedValue(
      new Error('get_milestone_due failed'),
    );
    await renderLoaded();
    expect(screen.getByText('Design')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});


// ── Due dates and overdue reclaim ────────────────────────────────────────────

describe('due dates and overdue reclaim', () => {
  // The component derives badges and guards from the real clock, so the
  // fixtures are anchored to the test's own wall-clock time.
  const NOW_S = Math.floor(Date.now() / 1000);
  const OVERDUE = NOW_S - 86_400;      // a day in the past, whatever the wall clock
  const UPCOMING = NOW_S + 30 * 86_400; // a month out

  const DUE_ESCROW: escrowLib.OnChainEscrow = {
    ...BASE_ESCROW,
    status: 'Funded',
    fundedAmount: 100_000_000n,
    milestones: [
      { title: 'Design', amount: 50_000_000n, released: false },
      { title: 'Build', amount: 50_000_000n, released: false },
    ],
  };

  beforeEach(() => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({ ...DUE_ESCROW });
    vi.spyOn(escrowLib, 'getMilestoneDues').mockResolvedValue([OVERDUE, UPCOMING]);
    vi.spyOn(escrowLib, 'buildSetMilestoneDueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(escrowLib, 'buildReclaimOverdueTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhashDue1');
  });

  async function renderLoaded() {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => expect(screen.getByText('Milestones')).toBeInTheDocument());
  }

  it('shows an overdue badge for the overdue milestone and a due chip for the upcoming one', async () => {
    await renderLoaded();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Due .+ UTC \(in /i).length).toBeGreaterThan(0);
  });

  it('shows the all-or-nothing due-date editor for the client', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /save due dates/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 1: design/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/due date for milestone 2: build/i),
    ).toBeInTheDocument();
  });

  it('hides the editor for the freelancer while still showing badges', async () => {
    wallet(FREELANCER);
    await renderLoaded();
    expect(
      screen.queryByRole('button', { name: /save due dates/i }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/overdue — due/i).length).toBeGreaterThan(0);
  });

  it('saves the full due-date vector in one transaction', async () => {
    await renderLoaded();
    fireEvent.change(screen.getByLabelText(/due date for milestone 1: design/i), {
      target: { value: '2026-06-01T12:00' },
    });
    fireEvent.change(screen.getByLabelText(/due date for milestone 2: build/i), {
      target: { value: '2026-06-30T09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save due dates/i }));

    await waitFor(() =>
      expect(escrowLib.buildSetMilestoneDueTx).toHaveBeenCalledTimes(1),
    );
    const [id, dues, source] = vi.mocked(escrowLib.buildSetMilestoneDueTx).mock
      .calls[0];
    expect(id).toBe(1);
    expect(source).toBe(CLIENT);
    expect(dues).toHaveLength(2);
    expect(dues[0]).toBe(Math.floor(new Date('2026-06-01T12:00').getTime() / 1000));
    expect(dues[1]).toBe(Math.floor(new Date('2026-06-30T09:00').getTime() / 1000));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
  });

  it('offers Reclaim only for the overdue unreleased milestone, behind a confirm step', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /reclaim overdue milestone 2/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /reclaim overdue milestone 1/i }),
    ).toBeInTheDocument();
    // Nothing is submitted before the user confirms.
    expect(submitLib.simulateSignSubmit).not.toHaveBeenCalled();
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('dismisses the reclaim dialog on Go back without submitting', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    );
    expect(escrowLib.buildReclaimOverdueTx).not.toHaveBeenCalled();
  });

  it('submits the reclaim transaction after confirmation and reloads dues', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /reclaim overdue milestone 1: design/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm reclaim/i }));
    await waitFor(() =>
      expect(escrowLib.buildReclaimOverdueTx).toHaveBeenCalledWith(1, 0, CLIENT),
    );
    expect(submitLib.simulateSignSubmit).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i),
    );
    // The post-transaction reload refreshes the deadlines as well.
    expect(escrowLib.getMilestoneDues).toHaveBeenCalled();
  });

  it('shows no reclaim button and no badges when no deadlines are published', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockResolvedValue([]);
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /reclaim/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Due .+ UTC/i)).not.toBeInTheDocument();
  });

  it('keeps rendering milestones when the deadline read fails', async () => {
    vi.mocked(escrowLib.getMilestoneDues).mockRejectedValue(
      new Error('get_milestone_due failed'),
    );
    await renderLoaded();
    expect(screen.getByText('Design')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
