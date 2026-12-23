'use client';

import React, { useId, useState } from 'react';
import type { OnChainMilestone } from '@/lib/stellar/escrow';
import type { MilestoneDue } from '@/lib/milestoneDue';

// ── datetime-local conversion helpers (pure, exported for tests) ─────────────

/** Render unix seconds as a `YYYY-MM-DDTHH:mm[:ss]` local-time input value. */
export function dueToInputValue(due: MilestoneDue): string {
  if (due === null) return '';
  const d = new Date(due * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const base =
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // Keep sub-minute precision so a value round-trips to the same instant.
  return d.getSeconds() !== 0 ? `${base}:${pad(d.getSeconds())}` : base;
}

/** Parse a `YYYY-MM-DDTHH:mm` local-time input value back to unix seconds. */
export function inputValueToDue(value: string): MilestoneDue {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// ── Component ────────────────────────────────────────────────────────────────

export interface MilestoneDueEditorProps {
  milestones: OnChainMilestone[];
  /** Current on-chain deadlines in unix seconds (`null` = unset). */
  initialDues: MilestoneDue[];
  /** Disables inputs and the save button while a transaction is in flight. */
  busy?: boolean;
  /** Called with the complete deadline vector (all-or-nothing). */
  onSave: (dues: MilestoneDue[]) => void;
}

/**
 * All-or-nothing deadline editor.
 *
 * The contract's `set_milestone_due` takes the entire vector in one
 * transaction, so saving is enabled only when every milestone has a date or
 * every field is cleared (which clears all deadlines). Partial input keeps
 * the save disabled and explains why.
 */
export default function MilestoneDueEditor({
  milestones,
  initialDues,
  busy = false,
  onSave,
}: MilestoneDueEditorProps) {
  const [values, setValues] = useState<string[]>(() =>
    milestones.map((_, i) => dueToInputValue(initialDues[i] ?? null)),
  );
  const hintId = useId();

  const filledCount = values.filter((v) => v !== '').length;
  const allFilled = filledCount === milestones.length;
  const allEmpty = filledCount === 0;
  const canSave = (allFilled || allEmpty) && milestones.length > 0;

  const setValue = (index: number, value: string) => {
    setValues((prev) => prev.map((v, i) => (i === index ? value : v)));
  };

  const handleSave = () => {
    if (!canSave) return;
    onSave(values.map(inputValueToDue));
  };

  return (
    <fieldset className="onchain-due-editor stack" disabled={busy}>
      <legend className="small muted">
        Milestone due dates — one transaction sets every deadline
      </legend>
      <ul className="onchain-due-rows">
        {milestones.map((ms, i) => {
          const inputId = `${hintId}-${i}`;
          return (
            <li key={i} className="onchain-due-row">
              <label htmlFor={inputId} className="small">
                Due date for milestone {i + 1}: {ms.title || `Milestone ${i + 1}`}
              </label>
              <input
                id={inputId}
                type="datetime-local"
                value={values[i] ?? ''}
                onChange={(e) => setValue(i, e.target.value)}
                aria-describedby={hintId}
                className="input"
              />
            </li>
          );
        })}
      </ul>
      <p id={hintId} className="small muted">
        {canSave
          ? 'Clear every field to remove all deadlines, or set every milestone.'
          : 'Set a date for every milestone, or clear all fields, before saving.'}
      </p>
      <button
        type="button"
        onClick={handleSave}
        disabled={!canSave || busy}
        aria-label="Save due dates"
        className="btn btn-secondary btn-sm"
      >
        Save due dates
      </button>
    </fieldset>
  );
}
