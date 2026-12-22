import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MilestoneDueEditor, {
  dueToInputValue,
  inputValueToDue,
} from '../MilestoneDueEditor';
import { axe } from 'vitest-axe';

const MILESTONES = [
  { title: 'Design', amount: 10_000_000n, released: false },
  { title: 'Dev', amount: 20_000_000n, released: false },
];

// A fixed instant whose local rendering is stable for round-trip checks:
// use the epoch so timezone offsets cancel in both directions.
const EPOCH = 0;

describe('conversion helpers', () => {
  it('round-trips unix seconds through the datetime-local value', () => {
    const value = dueToInputValue(1_700_000_000);
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/);
    expect(inputValueToDue(value)).toBe(1_700_000_000);
  });

  it('maps empty input to null and back', () => {
    expect(dueToInputValue(null)).toBe('');
    expect(inputValueToDue('')).toBeNull();
  });
});

describe('MilestoneDueEditor', () => {
  it('renders one labelled input per milestone, prefilled from current dues', () => {
    render(
      <MilestoneDueEditor
        milestones={MILESTONES}
        initialDues={[1_700_000_000, null]}
        onSave={vi.fn()}
      />,
    );
    const first = screen.getByLabelText(
      /due date for milestone 1: design/i,
    ) as HTMLInputElement;
    // jsdom normalizes datetime-local values with milliseconds; strip them.
    expect(first.value.replace(/\.\d{3}$/, '')).toBe(dueToInputValue(1_700_000_000));
    expect(
      screen.getByLabelText(/due date for milestone 2: dev/i),
    ).toHaveValue('');
  });

  it('disables saving while only some milestones have a date', () => {
    render(
      <MilestoneDueEditor
        milestones={MILESTONES}
        initialDues={[1_700_000_000, null]}
        onSave={vi.fn()}
      />,
    );
    const save = screen.getByRole('button', { name: /save due dates/i });
    expect(save).toBeDisabled();
    expect(screen.getByText(/set a date for every milestone/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/milestone 1: design/i), {
      target: { value: '2026-06-01T12:00' },
    });
    expect(save).toBeDisabled();
  });

  it('enables saving once every milestone has a date and submits the full vector', () => {
    const onSave = vi.fn();
    render(
      <MilestoneDueEditor milestones={MILESTONES} initialDues={[null, null]} onSave={onSave} />,
    );
    fireEvent.change(screen.getByLabelText(/milestone 1: design/i), {
      target: { value: '2026-06-01T12:00' },
    });
    fireEvent.change(screen.getByLabelText(/milestone 2: dev/i), {
      target: { value: '2026-07-01T09:30' },
    });
    const save = screen.getByRole('button', { name: /save due dates/i });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    expect(onSave).toHaveBeenCalledTimes(1);
    const [dues] = onSave.mock.calls[0];
    expect(dues).toHaveLength(2);
    expect(dues[0]).toBe(inputValueToDue('2026-06-01T12:00'));
    expect(dues[1]).toBe(inputValueToDue('2026-07-01T09:30'));
  });

  it('allows clearing every deadline in the same single transaction', () => {
    const onSave = vi.fn();
    render(
      <MilestoneDueEditor
        milestones={MILESTONES}
        initialDues={[1_700_000_000, 1_700_000_000]}
        onSave={onSave}
      />,
    );
    fireEvent.change(screen.getByLabelText(/milestone 1: design/i), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/milestone 2: dev/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save due dates/i }));

    expect(onSave).toHaveBeenCalledWith([null, null]);
  });

  it('disables inputs and saving while busy', () => {
    render(
      <MilestoneDueEditor
        milestones={MILESTONES}
        initialDues={[1_700_000_000, 1_700_000_000]}
        busy
        onSave={vi.fn()}
      />,
    );
    screen.getAllByLabelText(/due date for milestone/i).forEach((input) =>
      expect(input).toBeDisabled(),
    );
    expect(screen.getByRole('button', { name: /save due dates/i })).toBeDisabled();
  });

  it('round-trips an epoch due through the component state', () => {
    const onSave = vi.fn();
    render(
      <MilestoneDueEditor
        milestones={[MILESTONES[0]]}
        initialDues={[EPOCH]}
        onSave={onSave}
      />,
    );
    const input = screen.getByLabelText(/milestone 1: design/i);
    expect(input).toHaveValue(dueToInputValue(EPOCH));
    fireEvent.click(screen.getByRole('button', { name: /save due dates/i }));
    expect(onSave).toHaveBeenCalledWith([EPOCH]);
  });

  it('has no axe violations', async () => {
    const { container } = render(
      <MilestoneDueEditor
        milestones={MILESTONES}
        initialDues={[1_700_000_000, null]}
        onSave={vi.fn()}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
