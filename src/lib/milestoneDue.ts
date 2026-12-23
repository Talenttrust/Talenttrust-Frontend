/**
 * Milestone due-date presentation and export helpers.
 *
 * The escrow contract stores one optional deadline per milestone as unix
 * seconds (`set_milestone_due` / `get_milestone_due`). This module derives the
 * presentation state from those raw values and renders an RFC 5545 calendar
 * of the deadlines that are still ahead of us.
 *
 * Pure functions take explicit `now` arguments so tests can pin boundaries.
 */
import { sanitizeCell } from './csv';

export type MilestoneDueState = 'none' | 'upcoming' | 'due-soon' | 'overdue';

/** A deadline within this window of "now" is presented as due soon. */
export const DUE_SOON_WINDOW_MS = 72 * 60 * 60 * 1000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export type MilestoneDue = number | null;

/**
 * Derive the due state of one milestone.
 *
 * - `released` milestones never show a due chip.
 * - a missing/invalid deadline is `'none'`.
 * - the deadline instant itself counts as overdue (funds are reclaimable).
 * - deadlines inside {@link DUE_SOON_WINDOW_MS} count as due soon.
 */
export function dueState(
  dueAt: MilestoneDue | undefined,
  now: number,
  released = false,
): MilestoneDueState {
  if (released) return 'none';
  if (typeof dueAt !== 'number' || !Number.isFinite(dueAt)) return 'none';
  const dueMs = dueAt * 1000;
  if (now >= dueMs) return 'overdue';
  if (dueMs - now <= DUE_SOON_WINDOW_MS) return 'due-soon';
  return 'upcoming';
}

// ── Formatting ───────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Absolute, timezone-stable label, e.g. "5 Mar 2026, 14:30 UTC". */
export function formatDueAbsolute(dueAt: number): string {
  const d = new Date(dueAt * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

function humanizeSpan(ms: number): string {
  if (ms >= DAY_MS) return `${Math.round(ms / DAY_MS)} ${ms >= 2 * DAY_MS ? 'days' : 'day'}`;
  if (ms >= HOUR_MS) return `${Math.round(ms / HOUR_MS)} ${ms >= 2 * HOUR_MS ? 'hours' : 'hour'}`;
  return `${Math.round(ms / MINUTE_MS)} ${ms >= 2 * MINUTE_MS ? 'minutes' : 'minute'}`;
}

/** Relative label, e.g. "in 3 days", "2 days ago" or "due now". */
export function formatDueRelative(dueAt: number, now: number): string {
  const diffMs = dueAt * 1000 - now;
  if (Math.abs(diffMs) < MINUTE_MS) return 'due now';
  return diffMs > 0 ? `in ${humanizeSpan(diffMs)}` : `${humanizeSpan(-diffMs)} ago`;
}

// ── ICS export ──────────────────────────────────────────────────────────────

export interface MilestoneDueEvent {
  /** Stable identifier; include the milestone index so UIDs stay unique. */
  uid: string;
  title: string;
  /** Deadline in unix seconds. */
  dueAt: number;
  description?: string;
}

/** Escape text per RFC 5545: backslashes, semicolons, commas and newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n/g, '\\n')
    .replace(/[\r\n]/g, '\\n');
}

/**
 * Neutralise unsafe text before it reaches the calendar payload.
 *
 * Reuses the CSV module's formula sanitization so a milestone title such as
 * `=cmd|' /C calc'!A1` cannot smuggle executable-looking content into the
 * exported file.
 */
function safeText(value: string): string {
  return escapeIcsText(sanitizeCell(value));
}

/** Format unix seconds as an RFC 5545 UTC timestamp, e.g. 20260305T143000Z. */
export function icsTimestamp(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

/** One hour of calendar time per milestone deadline. */
export const ICS_EVENT_DURATION_SECONDS = 3600;

/**
 * Build a complete VCALENDAR document for the given events.
 *
 * Lines are CRLF-terminated (including the last) and text values are escaped;
 * the caller chooses which events to include (see {@link upcomingDueEvents}).
 */
export function buildMilestoneIcs(
  events: MilestoneDueEvent[],
  stampAt: number = Date.now() / 1000,
): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TalentTrust//Milestone Due Dates//EN',
    'CALSCALE:GREGORIAN',
  ];
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(event.uid)}`,
      `DTSTAMP:${icsTimestamp(Math.floor(stampAt))}`,
      `DTSTART:${icsTimestamp(event.dueAt)}`,
      `DTEND:${icsTimestamp(event.dueAt + ICS_EVENT_DURATION_SECONDS)}`,
      `SUMMARY:${safeText(event.title)}`,
    );
    if (event.description !== undefined) {
      lines.push(`DESCRIPTION:${safeText(event.description)}`);
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export interface DueEventInput {
  index: number;
  title: string;
  dueAt: MilestoneDue;
  released: boolean;
}

/**
 * Select the deadlines worth exporting: unreleased milestones whose due date
 * is still in the future, ordered by deadline then milestone index.
 */
export function upcomingDueEvents(
  contractTitle: string,
  milestones: DueEventInput[],
  now: number,
): MilestoneDueEvent[] {
  return milestones
    .filter((m) => {
      const state = dueState(m.dueAt, now, m.released);
      return state === 'upcoming' || state === 'due-soon';
    })
    .sort((a, b) => {
      const byDue = (a.dueAt as number) - (b.dueAt as number);
      return byDue !== 0 ? byDue : a.index - b.index;
    })
    .map((m) => ({
      uid: `milestone-${m.index}-${m.dueAt}@talenttrust`,
      title: `${contractTitle}: ${m.title || `Milestone ${m.index + 1}`}`,
      dueAt: m.dueAt as number,
      description: `Milestone ${m.index + 1} of ${contractTitle} is due.`,
    }));
}

/** Download a built calendar as a `.ics` file. */
export function downloadIcs(ics: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
