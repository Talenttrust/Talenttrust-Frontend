/**
 * Tests for OnChainMilestoneReview component.
 *
 * Uses the fakeSoroban integration harness for the submit/claim TX paths,
 * and stubs getMilestoneStatus/getReviewWindow for state-driven tests.
 */
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { OnChainMilestoneReview } from '../OnChainMilestoneReview';
import {
  createFakeSoroban,
  installFakeSoroban,
  buildEscrowScVal,
} from '@/test/fakeSoroban';
import type { OnChainEscrow } from '@/lib/stellar/escrow';

// jsdom Uint8Array fix (same as other on-chain tests)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Uint8Array = Object.getPrototypeOf(Buffer);

vi.mock('@/lib/stellar/rpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/rpc')>();
  const fake = await import('@/test/fakeSoroban');
  return {
    ...fake.rpcModuleWithFake(actual),
    simulateRead: vi.fn(),
  };
});
vi.mock('@/lib/stellar/freighter', async () => {
  const fake = await import('@/test/fakeSoroban');
  return fake.freighterModuleWithFake();
});

// Stub getMilestoneStatus and getReviewWindow; keep real builders.
vi.mock('@/lib/stellar/escrow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/escrow')>();
  return {
    ...actual,
    getMilestoneStatus: vi.fn(),
    getReviewWindow: vi.fn(),
  };
});

import { getMilestoneStatus, getReviewWindow } from '@/lib/stellar/escrow';
const mockGetStatus = vi.mocked(getMilestoneStatus);
const mockGetWindow = vi.mocked(getReviewWindow);

const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const FREELANCER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV';
const TOKEN = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

const FUNDED_ESCROW: OnChainEscrow = {
  id: 1,
  client: CLIENT,
  freelancer: FREELANCER,
  token: TOKEN,
  totalAmount: 100_000_000n,
  fundedAmount: 100_000_000n,
  releasedAmount: 0n,
  status: 'Funded',
  milestones: [
    { title: 'Design', amount: 50_000_000n, released: false },
    { title: 'Build', amount: 50_000_000n, released: false },
  ],
};

function setup(script: Parameters<typeof createFakeSoroban>[0] = {}) {
  const fake = createFakeSoroban({
    readRetval: buildEscrowScVal(FUNDED_ESCROW),
    walletAddress: FREELANCER,
    ...script,
  });
  installFakeSoroban(fake);
  return fake;
}

beforeEach(() => {
  mockGetStatus.mockResolvedValue('Pending');
  mockGetWindow.mockResolvedValue(300);
  setup();
});

afterEach(() => {
  installFakeSoroban(null);
  vi.useRealTimers();
});

// ── Freelancer — Pending milestone ────────────────────────────────────────────

describe('freelancer on a Pending milestone', () => {
  it('renders a Submit button', async () => {
    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={vi.fn()}
      />
    );
    expect(await screen.findByRole('button', { name: /submit milestone 1/i })).toBeInTheDocument();
  });

  it('Submit button is disabled when isBusy=true', async () => {
    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={true}
        onSuccess={vi.fn()}
      />
    );
    const btn = await screen.findByRole('button', { name: /submit milestone 1/i });
    expect(btn).toBeDisabled();
  });

  it('clicking Submit runs the full pipeline and calls onSuccess', async () => {
    const fake = setup({ walletAddress: FREELANCER });
    const onSuccess = vi.fn();
    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={onSuccess}
      />
    );

    const btn = await screen.findByRole('button', { name: /submit milestone 1/i });
    fireEvent.click(btn);

    // Wait for the full pipeline (sign + send + poll) to complete
    await waitFor(() => expect(fake.calls).toContain('signTransaction'), { timeout: 5000 });
    await waitFor(() => expect(fake.calls).toContain('sendTransaction'), { timeout: 5000 });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled(), { timeout: 5000 });
  }, 10_000);
});

// ── Freelancer — Submitted milestone (countdown) ──────────────────────────────

describe('freelancer on a Submitted milestone (review window active)', () => {
  it('shows a countdown when the review window has not elapsed', async () => {
    // Window = 300 s; submittedAt = Date.now() → claimable in 300 s
    mockGetStatus.mockResolvedValue('Submitted');
    mockGetWindow.mockResolvedValue(300);

    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={vi.fn()}
      />
    );

    // Flush the async status load
    await act(async () => {});

    expect(await screen.findByText(/claim in/i)).toBeInTheDocument();
  });
});

// ── Freelancer — Submitted milestone (claimable) ──────────────────────────────

describe('freelancer on a Submitted milestone (review window elapsed)', () => {
  it('renders a Claim button when the window is 0', async () => {
    // Window = 0 → claimableAt = submittedAt → now >= claimTs immediately
    mockGetStatus.mockResolvedValue('Submitted');
    mockGetWindow.mockResolvedValue(0);

    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={vi.fn()}
      />
    );
    expect(await screen.findByRole('button', { name: /claim milestone 1/i })).toBeInTheDocument();
  });

  it('clicking Claim runs the pipeline and calls onSuccess', async () => {
    mockGetStatus.mockResolvedValue('Submitted');
    mockGetWindow.mockResolvedValue(0);
    const fake = setup({ walletAddress: FREELANCER });
    const onSuccess = vi.fn();

    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={onSuccess}
      />
    );

    const btn = await screen.findByRole('button', { name: /claim milestone 1/i });
    fireEvent.click(btn);

    await waitFor(() => expect(fake.calls).toContain('signTransaction'), { timeout: 5000 });
    await waitFor(() => expect(fake.calls).toContain('sendTransaction'), { timeout: 5000 });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled(), { timeout: 5000 });
  }, 10_000);
});

// ── Client — does not see Submit/Claim ───────────────────────────────────────

describe('client on a Submitted milestone', () => {
  it('renders nothing for the client (Release is in the parent)', async () => {
    mockGetStatus.mockResolvedValue('Submitted');
    mockGetWindow.mockResolvedValue(300);

    const { container } = render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={CLIENT}
        isBusy={false}
        onSuccess={vi.fn()}
      />
    );
    // Let status load; client sees nothing
    await act(async () => {});
    expect(container.firstChild).toBeNull();
  });
});

// ── Error handling ────────────────────────────────────────────────────────────

describe('error handling', () => {
  it('shows an error alert when submit simulation fails', async () => {
    setup({ actionSimulateError: 'Error(Contract, #42)', walletAddress: FREELANCER });
    mockGetStatus.mockResolvedValue('Pending');

    render(
      <OnChainMilestoneReview
        escrow={FUNDED_ESCROW}
        milestoneIndex={0}
        address={FREELANCER}
        isBusy={false}
        onSuccess={vi.fn()}
      />
    );

    const btn = await screen.findByRole('button', { name: /submit milestone 1/i });
    fireEvent.click(btn);

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toBeInTheDocument();
  }, 10_000);
});
