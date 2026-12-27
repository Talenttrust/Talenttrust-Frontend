/** A milestone amount as it appears in an on-chain escrow or proposal. */
export interface ChangeOrderMilestone {
  amount: bigint | number | string;
  released?: boolean;
}

export interface ChangeOrderDiff {
  index: number;
  current: bigint;
  proposed: bigint;
  delta: bigint;
  locked: boolean;
}

export interface ChangeOrderDelta {
  /** Proposed total minus the current total. Positive means more funding. */
  totalDelta: bigint;
  /** One entry for every milestone, including unchanged and locked entries. */
  perMilestone: ChangeOrderDiff[];
  /** Alias useful to callers that want to display only the diffs. */
  diffs: ChangeOrderDiff[];
}

function amount(value: bigint | number | string, index: number): bigint {
  try {
    const result = typeof value === 'bigint' ? value : BigInt(value);
    if (result < 0n) throw new Error('negative');
    return result;
  } catch {
    throw new TypeError(`Invalid change-order amount at milestone ${index}.`);
  }
}

/**
 * Compare a full-length change-order vector with the current milestones.
 * Released milestones are immutable: attempting to change one is rejected
 * before a transaction can be built.
 */
export function changeOrderDelta(
  current: readonly ChangeOrderMilestone[],
  proposed: readonly ChangeOrderMilestone[] | readonly (bigint | number | string)[],
): ChangeOrderDelta {
  if (current.length !== proposed.length) {
    throw new RangeError('A change order must include every milestone.');
  }

  const perMilestone = current.map((milestone, index) => {
    const currentAmount = amount(milestone.amount, index);
    const candidate = proposed[index];
    const proposedAmount =
      typeof candidate === 'object' && candidate !== null && 'amount' in candidate
        ? amount(candidate.amount, index)
        : amount(candidate as bigint | number | string, index);
    const locked = milestone.released === true;
    if (locked && proposedAmount !== currentAmount) {
      throw new Error(`Released milestone ${index + 1} cannot be changed.`);
    }
    return {
      index,
      current: currentAmount,
      proposed: proposedAmount,
      delta: proposedAmount - currentAmount,
      locked,
    } satisfies ChangeOrderDiff;
  });

  return {
    totalDelta: perMilestone.reduce((sum, item) => sum + item.delta, 0n),
    perMilestone,
    diffs: perMilestone,
  };
}
