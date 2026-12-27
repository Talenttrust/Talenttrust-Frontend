import { describe, expect, it } from 'vitest';
import { changeOrderDelta } from '@/lib/changeOrder';

describe('changeOrderDelta', () => {
  it('reports added cost and each milestone delta', () => {
    const result = changeOrderDelta(
      [{ amount: 100n, released: false }, { amount: 250n, released: false }],
      [150n, 300n],
    );
    expect(result.totalDelta).toBe(100n);
    expect(result.perMilestone.map((item) => item.delta)).toEqual([50n, 50n]);
  });

  it('reports refunds as a negative total', () => {
    const result = changeOrderDelta([{ amount: 500n, released: false }], [{ amount: 350n }]);
    expect(result.totalDelta).toBe(-150n);
    expect(result.diffs[0]).toMatchObject({ current: 500n, proposed: 350n, delta: -150n });
  });

  it('rejects changes to released milestones', () => {
    expect(() =>
      changeOrderDelta([{ amount: 100n, released: true }, { amount: 200n, released: false }], [101n, 250n]),
    ).toThrow(/released milestone 1/i);
  });

  it('requires a full-length vector', () => {
    expect(() => changeOrderDelta([{ amount: 100n, released: false }], [])).toThrow(/every milestone/i);
  });
});
