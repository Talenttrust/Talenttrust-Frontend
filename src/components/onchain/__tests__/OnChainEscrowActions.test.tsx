import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { vi } from 'vitest';
import OnChainEscrowActions from '../OnChainEscrowActions';
import * as escrowLib from '@/lib/stellar/escrow';
import * as submitLib from '@/lib/stellar/submit';
import { useWallet } from '@/components/wallet/WalletProvider';
import { escrowErrorMessage } from '@/lib/stellar/errors';

const rpcMock = vi.hoisted(() => ({ simulateContractCallFor: vi.fn() }));

vi.mock('@/lib/stellar/rpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/rpc')>();
  return { ...actual, simulateContractCallFor: rpcMock.simulateContractCallFor };
});

vi.mock('@/components/wallet/WalletProvider');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockUseWallet = useWallet as unknown as ReturnType<typeof vi.fn>;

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
  rpcMock.simulateContractCallFor.mockRejectedValue(new Error('offline'));
  wallet();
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

  it('shows read-only note for freelancer', async () => {
    wallet(FREELANCER);
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByText(/only the client can take actions/i)).toBeInTheDocument()
    );
  });

  it('shows read-only note for anonymous visitor', async () => {
    wallet(null);
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() =>
      expect(screen.getByText(/only the client can take actions/i)).toBeInTheDocument()
    );
  });

  it('executes deposit and shows Confirmed', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /fund contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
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
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /cancel contract/i })).toBeInTheDocument();
  });

  it('closes dialog on Go back', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
  });

  it('closes dialog on Escape', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
  });

  it('submits cancel on Confirm cancel', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));
    await waitFor(() => expect(submitLib.simulateSignSubmit).toHaveBeenCalled());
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

  async function clickFund() {
    await waitFor(() => screen.getByRole('button', { name: /fund contract/i }));
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
  }

  it('shows error for InvalidStatus (code 10)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('InvalidStatus'));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(10)!)
    );
  });

  it('shows error for MilestoneAlreadyReleased (code 12)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('MilestoneAlreadyReleased'));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(12)!)
    );
  });

  it('shows error for InsufficientFunds (code 13)', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('InsufficientFunds'));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(13)!)
    );
  });

  it('shows error on wallet rejection', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('Transaction cancelled by user.'));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Signature rejected: you cancelled the request in your wallet.')
    );
  });

  it('shows error on RPC timeout', async () => {
    vi
      .spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error('RPC timeout'));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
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
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(3)!),
    );
  });

  it('keeps a formatted escrow-funds error instead of treating it as an XLM fee error', async () => {
    vi.spyOn(submitLib, 'simulateSignSubmit')
      .mockRejectedValue(new Error(escrowErrorMessage(13)));
    render(<OnChainEscrowActions id={1} />);
    await clickFund();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(escrowErrorMessage(13)!),
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('Friendbot');
  });

  it('shows error for zero deposit amount', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('spinbutton', { name: /deposit amount/i }));
    fireEvent.change(screen.getByRole('spinbutton', { name: /deposit amount/i }), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid amount/i);
  });

  it('shows error when deposit exceeds remaining', async () => {
    render(<OnChainEscrowActions id={1} />);
    await waitFor(() => screen.getByRole('spinbutton', { name: /deposit amount/i }));
    fireEvent.change(screen.getByRole('spinbutton', { name: /deposit amount/i }), {
      target: { value: '999' },
    });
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
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed/i)
    );
  });
});

// ── Token metadata decimals ───────────────────────────────────────────────────

describe('token metadata decimals', () => {
  const setupToken = (token: string) => {
    vi.spyOn(escrowLib, 'getContract').mockResolvedValue({
      ...BASE_ESCROW,
      token,
      totalAmount: 100_000_000n,
      fundedAmount: 0n,
    });
    vi.spyOn(escrowLib, 'buildDepositTx').mockResolvedValue({
      xdr: 'fakexdr',
      networkPassphrase: 'Test',
    });
    vi.spyOn(submitLib, 'simulateSignSubmit').mockResolvedValue('txhash-usdc');
  };

  it('reformats the deposit prefill when metadata resolves after the escrow loads', async () => {
    const TOKEN = 'CUSDC6DECIMALSPENDINGFIXTURE000000000000000000000000000001';
    setupToken(TOKEN);

    let resolveSymbol!: (value: unknown) => void;
    let resolveDecimals!: (value: unknown) => void;
    const symbolPromise = new Promise<unknown>((resolve) => { resolveSymbol = resolve; });
    const decimalsPromise = new Promise<unknown>((resolve) => { resolveDecimals = resolve; });
    rpcMock.simulateContractCallFor.mockImplementation((_id: string, method: string) =>
      method === 'symbol' ? symbolPromise : decimalsPromise,
    );

    render(<OnChainEscrowActions id={1} />);

    const input = await screen.findByRole('spinbutton', { name: /deposit amount in xlm/i });
    await waitFor(() => expect(input).toHaveValue(10));
    await waitFor(() => expect(rpcMock.simulateContractCallFor).toHaveBeenCalledTimes(2));

    await act(async () => {
      resolveSymbol('USDC');
      resolveDecimals(6);
    });

    await waitFor(() => expect(input).toHaveValue(100));
    expect(screen.getByRole('spinbutton', { name: /deposit amount in usdc/i })).toBe(input);
  });

  it('parses the deposit amount with the token 6 decimals and hides the raw address', async () => {
    const TOKEN = 'CUSDC6DECIMALSPARSINGFIXTURE000000000000000000000000000002';
    setupToken(TOKEN);
    rpcMock.simulateContractCallFor.mockImplementation(async (_id: string, method: string) =>
      method === 'symbol' ? 'USDC' : 6,
    );

    render(<OnChainEscrowActions id={1} />);

    const input = await screen.findByRole('spinbutton', { name: /deposit amount in usdc/i });
    await waitFor(() => expect(input).toHaveValue(100));
    expect(screen.queryByText(new RegExp(TOKEN))).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));

    await waitFor(() =>
      expect(escrowLib.buildDepositTx).toHaveBeenCalledWith(1, 12_500_000n, CLIENT),
    );
  });

  it('rejects fractional digits beyond the token decimals', async () => {
    const TOKEN = 'CUSDC6DECIMALSPARSINGFIXTURE000000000000000000000000000003';
    setupToken(TOKEN);
    rpcMock.simulateContractCallFor.mockImplementation(async (_id: string, method: string) =>
      method === 'symbol' ? 'USDC' : 6,
    );

    render(<OnChainEscrowActions id={1} />);

    const input = await screen.findByRole('spinbutton', { name: /deposit amount in usdc/i });
    await waitFor(() => expect(input).toHaveValue(100));

    fireEvent.change(input, { target: { value: '1.1234567' } });
    fireEvent.click(screen.getByRole('button', { name: /fund contract/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/too many decimal places \(max 6\)/i);
    expect(escrowLib.buildDepositTx).not.toHaveBeenCalled();
  });
});
