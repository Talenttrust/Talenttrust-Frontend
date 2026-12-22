import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { useWallet } from '@/components/wallet/WalletProvider';
import * as escrowLib from '@/lib/stellar/escrow';

vi.mock('@/components/wallet/WalletProvider');
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [k: string]: unknown }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockUseWallet = useWallet as unknown as ReturnType<typeof vi.fn>;

const ADDR = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function wallet(address: string | null = ADDR) {
  mockUseWallet.mockReturnValue({
    address,
    isConnecting: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    state: address ? { type: 'connected', address } : { type: 'disconnected' },
    error: null,
    refresh: vi.fn(),
    signTx: vi.fn(),
  });
}

const BASE_SUMMARY: escrowLib.OnChainEscrowSummary = {
  id: 1,
  client: ADDR,
  freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV',
  token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  totalAmount: 100_000_000n,
  fundedAmount: 50_000_000n,
  releasedAmount: 10_000_000n,
  status: 'Funded',
};

function makeSummaries(count: number, startId = 1): escrowLib.OnChainEscrowSummary[] {
  return Array.from({ length: count }, (_, i) => ({ ...BASE_SUMMARY, id: startId + i }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  wallet();
  vi.spyOn(escrowLib, 'listPartyEscrowIds').mockResolvedValue([]);
  vi.spyOn(escrowLib, 'getEscrowSummaries').mockResolvedValue([]);
});

// ── connect-wallet gate ───────────────────────────────────────────────────────

describe('OnChainEscrowList — connect-wallet gate', () => {
  it('shows connect prompt when no wallet is connected', async () => {
    wallet(null);
    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);
    expect(screen.getByRole('button', { name: /connect wallet/i })).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(escrowLib.listPartyEscrowIds).not.toHaveBeenCalled();
  });

  it('calls connect() when the button is clicked', async () => {
    wallet(null);
    const connectFn = vi.fn();
    mockUseWallet.mockReturnValue({
      address: null,
      isConnecting: false,
      connect: connectFn,
      disconnect: vi.fn(),
      state: { type: 'disconnected' },
      error: null,
      refresh: vi.fn(),
      signTx: vi.fn(),
    });
    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);
    fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
    expect(connectFn).toHaveBeenCalled();
  });

  it('issues no RPC calls before a wallet address is known', async () => {
    wallet(null);
    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);
    // Allow any pending effects to settle.
    await new Promise((r) => setTimeout(r, 50));
    expect(escrowLib.listPartyEscrowIds).not.toHaveBeenCalled();
  });
});

// ── loading + data ────────────────────────────────────────────────────────────

describe('OnChainEscrowList — loading and data', () => {
  it('shows a loading skeleton then renders escrow rows', async () => {
    vi.spyOn(escrowLib, 'listPartyEscrowIds').mockResolvedValue([1, 2]);
    vi.spyOn(escrowLib, 'getEscrowSummaries').mockResolvedValue(makeSummaries(2, 1));

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    await waitFor(() =>
      expect(screen.getByRole('list', { name: /on-chain escrows/i })).toBeInTheDocument(),
    );

    const items = within(screen.getByRole('list', { name: /on-chain escrows/i })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('#1');
    expect(items[0]).toHaveTextContent('Funded');
    expect(items[0]).toHaveTextContent('10.0 XLM');
    expect(within(items[0]).getByRole('link', { name: /view on-chain actions for escrow #1/i })).toHaveAttribute(
      'href',
      '/contracts/onchain/1',
    );
  });

  it('shows the empty-state message when the index is empty', async () => {
    vi.spyOn(escrowLib, 'listPartyEscrowIds').mockResolvedValue([]);
    vi.spyOn(escrowLib, 'getEscrowSummaries').mockResolvedValue([]);

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/no on-chain escrows found/i),
    );
  });

  it('shows an error alert and no rows when the RPC call fails', async () => {
    vi.spyOn(escrowLib, 'listPartyEscrowIds').mockRejectedValue(new Error('RPC timeout'));
    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/rpc timeout/i),
    );
    expect(screen.queryByRole('list', { name: /on-chain escrows/i })).not.toBeInTheDocument();
  });
});

// ── role toggle ───────────────────────────────────────────────────────────────

describe('OnChainEscrowList — role toggle', () => {
  it('fetches client escrows by default and switches to freelancer on toggle', async () => {
    const listSpy = vi.spyOn(escrowLib, 'listPartyEscrowIds').mockResolvedValue([]);

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(1));
    expect(listSpy).toHaveBeenNthCalledWith(1, ADDR, 'client', 0, escrowLib.PARTY_INDEX_PAGE_SIZE);

    // "Client" button should be pressed
    expect(screen.getByRole('button', { name: /client/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /freelancer/i })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: /freelancer/i }));

    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
    expect(listSpy).toHaveBeenNthCalledWith(2, ADDR, 'freelancer', 0, escrowLib.PARTY_INDEX_PAGE_SIZE);
  });

  it('resets the list when switching roles — no duplicates from the old page', async () => {
    vi.spyOn(escrowLib, 'listPartyEscrowIds')
      .mockResolvedValueOnce([1, 2])
      .mockResolvedValueOnce([3]);
    vi.spyOn(escrowLib, 'getEscrowSummaries')
      .mockResolvedValueOnce(makeSummaries(2, 1))
      .mockResolvedValueOnce(makeSummaries(1, 3));

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    await waitFor(() =>
      expect(within(screen.getByRole('list', { name: /on-chain escrows/i })).getAllByRole('listitem')).toHaveLength(2),
    );

    fireEvent.click(screen.getByRole('button', { name: /freelancer/i }));

    await waitFor(() => {
      const items = within(screen.getByRole('list', { name: /on-chain escrows/i })).getAllByRole('listitem');
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent('#3');
    });
  });
});

// ── load-more paging ──────────────────────────────────────────────────────────

describe('OnChainEscrowList — load-more paging', () => {
  it('shows Load more when a full page is returned and appends without duplicates', async () => {
    const PAGE = escrowLib.PARTY_INDEX_PAGE_SIZE;
    const firstPageIds = Array.from({ length: PAGE }, (_, i) => i + 1);
    const secondPageIds = [PAGE + 1, PAGE + 2];

    vi.spyOn(escrowLib, 'listPartyEscrowIds')
      .mockResolvedValueOnce(firstPageIds)
      .mockResolvedValueOnce(secondPageIds);
    vi.spyOn(escrowLib, 'getEscrowSummaries')
      .mockResolvedValueOnce(makeSummaries(PAGE, 1))
      .mockResolvedValueOnce(makeSummaries(2, PAGE + 1));

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    const loadMore = await screen.findByRole('button', { name: /load more/i });
    expect(loadMore).toBeInTheDocument();

    fireEvent.click(loadMore);

    await waitFor(() => {
      const items = within(screen.getByRole('list', { name: /on-chain escrows/i })).getAllByRole('listitem');
      expect(items).toHaveLength(PAGE + 2);
    });
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('calls listPartyEscrowIds with the correct start offset on Load more', async () => {
    const PAGE = escrowLib.PARTY_INDEX_PAGE_SIZE;
    const listSpy = vi.spyOn(escrowLib, 'listPartyEscrowIds')
      .mockResolvedValueOnce(Array.from({ length: PAGE }, (_, i) => i + 1))
      .mockResolvedValueOnce([]);
    vi.spyOn(escrowLib, 'getEscrowSummaries')
      .mockResolvedValueOnce(makeSummaries(PAGE, 1))
      .mockResolvedValueOnce([]);

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    const loadMore = await screen.findByRole('button', { name: /load more/i });
    fireEvent.click(loadMore);

    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
    expect(listSpy).toHaveBeenNthCalledWith(2, ADDR, 'client', PAGE, PAGE);
  });

  it('deduplicates ids that appear on multiple pages', async () => {
    const PAGE = escrowLib.PARTY_INDEX_PAGE_SIZE;
    // First page returns PAGE ids (triggers "Load more").
    // Second page overlaps with ids 1 and 2 (should be filtered out).
    const firstIds = Array.from({ length: PAGE }, (_, i) => i + 1);
    const secondIds = [1, 2, PAGE + 1]; // 1 and 2 are duplicates

    vi.spyOn(escrowLib, 'listPartyEscrowIds')
      .mockResolvedValueOnce(firstIds)
      .mockResolvedValueOnce(secondIds);
    vi.spyOn(escrowLib, 'getEscrowSummaries')
      .mockResolvedValueOnce(makeSummaries(PAGE, 1))
      .mockResolvedValueOnce(makeSummaries(1, PAGE + 1)); // only called for id PAGE+1

    const { default: OnChainEscrowList } = await import('../OnChainEscrowList');
    render(<OnChainEscrowList />);

    const loadMore = await screen.findByRole('button', { name: /load more/i });
    fireEvent.click(loadMore);

    await waitFor(() => {
      const items = within(screen.getByRole('list', { name: /on-chain escrows/i })).getAllByRole('listitem');
      // Only PAGE + 1 unique rows (1 new id from second page)
      expect(items).toHaveLength(PAGE + 1);
    });

    // getEscrowSummaries should have been called for the fresh id only
    const summaryCall2 = vi.mocked(escrowLib.getEscrowSummaries).mock.calls[1];
    expect(summaryCall2[0]).toEqual([PAGE + 1]);
  });
});
