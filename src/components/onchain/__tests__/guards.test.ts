import { computeGuards } from '../OnChainEscrowActions';
import type { OnChainEscrow } from '@/lib/stellar/escrow';

const CLIENT = 'GCLIENT111';
const FREELANCER = 'GFREELANCER111';

function make(overrides: Partial<OnChainEscrow> = {}): OnChainEscrow {
  return {
    id: 1,
    client: CLIENT,
    freelancer: FREELANCER,
    token: 'GTOKEN',
    totalAmount: 100_000_000n,
    fundedAmount: 0n,
    releasedAmount: 0n,
    status: 'Created',
    milestones: [
      { title: 'Design', amount: 50_000_000n, released: false },
      { title: 'Dev', amount: 50_000_000n, released: false },
    ],
    ...overrides,
  };
}

describe('computeGuards — button visibility', () => {
  test('client + Created: canFund, canCancel, no release (not funded)', () => {
    const g = computeGuards(make({ status: 'Created' }), CLIENT);
    expect(g.canFund).toBe(true);
    expect(g.canCancel).toBe(true);
    expect(g.canReleaseMilestone(0)).toBe(false);
    expect(g.canDispute).toBe(false);
  });

  test('client + Funded + full balance: canRelease both milestones', () => {
    const g = computeGuards(
      make({ status: 'Funded', fundedAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canReleaseMilestone(0)).toBe(true);
    expect(g.canReleaseMilestone(1)).toBe(true);
    expect(g.canCancel).toBe(true);
    expect(g.canDispute).toBe(true);
  });

  test('client + Funded + insufficient balance: no release', () => {
    const g = computeGuards(
      make({
        status: 'Funded',
        fundedAmount: 10_000_000n,
        milestones: [{ title: 'Big', amount: 50_000_000n, released: false }],
      }),
      CLIENT
    );
    expect(g.canReleaseMilestone(0)).toBe(false);
  });

  test('client + Funded + milestone already released: no release', () => {
    const g = computeGuards(
      make({
        status: 'Funded',
        fundedAmount: 100_000_000n,
        milestones: [{ title: 'Done', amount: 50_000_000n, released: true }],
      }),
      CLIENT
    );
    expect(g.canReleaseMilestone(0)).toBe(false);
  });

  test('client + fully funded: canFund = false', () => {
    const g = computeGuards(
      make({ status: 'Funded', fundedAmount: 100_000_000n, totalAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canFund).toBe(false);
  });

  test('client + Completed: no actions', () => {
    const g = computeGuards(
      make({ status: 'Completed', fundedAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canFund).toBe(false);
    expect(g.canReleaseMilestone(0)).toBe(false);
    expect(g.canCancel).toBe(false);
  });

  test('client + Cancelled: no actions', () => {
    const g = computeGuards(make({ status: 'Cancelled' }), CLIENT);
    expect(g.canFund).toBe(false);
    expect(g.canCancel).toBe(false);
  });

  test('client + Disputed: no funding/release/cancel/dispute actions', () => {
    const g = computeGuards(
      make({ status: 'Disputed', fundedAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canFund).toBe(false);
    expect(g.canReleaseMilestone(0)).toBe(false);
    expect(g.canCancel).toBe(false);
    expect(g.canDispute).toBe(false);
    expect(g.canResolve).toBe(false);
  });

  test('client + Resolved: no actions', () => {
    const g = computeGuards(
      make({ status: 'Resolved', fundedAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canFund).toBe(false);
    expect(g.canReleaseMilestone(0)).toBe(false);
    expect(g.canCancel).toBe(false);
    expect(g.canDispute).toBe(false);
    expect(g.canResolve).toBe(false);
  });

  test('freelancer can dispute a funded escrow but cannot fund, release or cancel', () => {
    const g = computeGuards(
      make({ status: 'Funded', fundedAmount: 100_000_000n }),
      FREELANCER
    );
    expect(g.canFund).toBe(false);
    expect(g.canReleaseMilestone(0)).toBe(false);
    expect(g.canCancel).toBe(false);
    expect(g.canDispute).toBe(true);
    expect(g.canResolve).toBe(false);
  });

  test('arbiter can resolve a disputed escrow only', () => {
    const arbiter = 'GARBITER111';
    const disputed = make({ status: 'Disputed', fundedAmount: 100_000_000n });
    expect(computeGuards(disputed, arbiter, true).canResolve).toBe(true);
    expect(computeGuards(disputed, arbiter, false).canResolve).toBe(false);
    expect(computeGuards(make({ status: 'Funded', fundedAmount: 100_000_000n }), arbiter, true).canResolve).toBe(false);
  });

  test('anonymous (null address): no actions', () => {
    const g = computeGuards(make(), null);
    expect(g.canFund).toBe(false);
    expect(g.canCancel).toBe(false);
    expect(g.canDispute).toBe(false);
    expect(g.canResolve).toBe(false);
  });

  test('null escrow: no actions', () => {
    const g = computeGuards(null, CLIENT);
    expect(g.canFund).toBe(false);
    expect(g.canCancel).toBe(false);
  });

  test('out-of-bounds milestone index: false', () => {
    const g = computeGuards(
      make({ status: 'Funded', fundedAmount: 100_000_000n }),
      CLIENT
    );
    expect(g.canReleaseMilestone(99)).toBe(false);
  });
});


// ── Due-date guards ──────────────────────────────────────────────────────────

describe('computeGuards — due dates and reclaim', () => {
  const NOW = Date.UTC(2026, 2, 1, 12, 0, 0);
  const PAST = (NOW - 86_400_000) / 1000;   // overdue by a day
  const FUTURE = (NOW + 86_400_000) / 1000;  // upcoming
  const DAY_MS = 86_400;

  function funded(overrides: Partial<OnChainEscrow> = {}): OnChainEscrow {
    return make({ status: 'Funded', fundedAmount: 100_000_000n, ...overrides });
  }

  test('client on Created/Funded can set the due-date vector', () => {
    expect(computeGuards(make({ status: 'Created' }), CLIENT).canSetDue).toBe(true);
    expect(computeGuards(funded(), CLIENT).canSetDue).toBe(true);
  });

  test('freelancer and anonymous callers cannot set due dates', () => {
    expect(computeGuards(funded(), FREELANCER).canSetDue).toBe(false);
    expect(computeGuards(funded(), null).canSetDue).toBe(false);
  });

  test('terminal statuses cannot set due dates', () => {
    for (const status of ['Completed', 'Cancelled', 'Disputed', 'Resolved'] as const) {
      expect(computeGuards(funded({ status }), CLIENT).canSetDue).toBe(false);
    }
  });

  test('reclaim is offered for an overdue unreleased milestone', () => {
    const g = computeGuards(funded(), CLIENT, [PAST, FUTURE], NOW);
    expect(g.canReclaimMilestone(0)).toBe(true);
    expect(g.canReclaimMilestone(1)).toBe(false);
  });

  test('reclaim stays hidden before the deadline passes', () => {
    const g = computeGuards(funded(), CLIENT, [FUTURE, null], NOW);
    expect(g.canReclaimMilestone(0)).toBe(false);
    expect(g.canReclaimMilestone(1)).toBe(false);
  });

  test('reclaim requires a deadline to exist', () => {
    const g = computeGuards(funded(), CLIENT, [null, PAST], NOW);
    expect(g.canReclaimMilestone(0)).toBe(false);
  });

  test('reclaim is not offered for a released milestone, even overdue', () => {
    const escrow = funded({
      milestones: [
        { title: 'Design', amount: 50_000_000n, released: true },
        { title: 'Dev', amount: 50_000_000n, released: false },
      ],
    });
    const g = computeGuards(escrow, CLIENT, [PAST, PAST], NOW);
    expect(g.canReclaimMilestone(0)).toBe(false);
    expect(g.canReclaimMilestone(1)).toBe(true);
  });

  test('reclaim is not offered while escrow funds cannot cover the milestone', () => {
    const g = computeGuards(
      funded({ fundedAmount: 10_000_000n }),
      CLIENT,
      [PAST, PAST],
      NOW,
    );
    expect(g.canReclaimMilestone(0)).toBe(false);
  });

  test('reclaim is not offered before the contract is funded', () => {
    const g = computeGuards(make({ status: 'Created' }), CLIENT, [PAST, PAST], NOW);
    expect(g.canReclaimMilestone(0)).toBe(false);
  });

  test('reclaim flips to overdue exactly when now reaches the deadline', () => {
    const dueAt = (NOW + DAY_MS * 1000) / 1000;
    const before = computeGuards(funded(), CLIENT, [dueAt], NOW);
    const at = computeGuards(funded(), CLIENT, [dueAt], NOW + DAY_MS * 1000);
    expect(before.canReclaimMilestone(0)).toBe(false);
    expect(at.canReclaimMilestone(0)).toBe(true);
  });
});
