import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DUE_SOON_WINDOW_MS,
  dueState,
  formatDueAbsolute,
  formatDueRelative,
  buildMilestoneIcs,
  escapeIcsText,
  icsTimestamp,
  upcomingDueEvents,
  downloadIcs,
  type MilestoneDueEvent,
} from '../milestoneDue';

// Fixed reference instants. dueAt is unix seconds; now is milliseconds.
const NOW = Date.UTC(2026, 2, 1, 12, 0, 0); // 1 Mar 2026 12:00 UTC
const DAY_S = 86_400;
const HOUR_S = 3_600;
const MIN_S = 60;

describe('dueState boundaries', () => {
  it('returns none when there is no deadline', () => {
    expect(dueState(undefined, NOW)).toBe('none');
    expect(dueState(null, NOW)).toBe('none');
    expect(dueState(Number.NaN, NOW)).toBe('none');
  });

  it('returns none for released milestones even when overdue', () => {
    const due = (NOW / 1000) - 10 * DAY_S;
    expect(dueState(due, NOW, true)).toBe('none');
  });

  it('returns upcoming when the deadline is further away than the due-soon window', () => {
    const due = (NOW + DUE_SOON_WINDOW_MS + 1000) / 1000;
    expect(dueState(due, NOW)).toBe('upcoming');
  });

  it('returns due-soon exactly at the window boundary and inside it', () => {
    expect(dueState((NOW + DUE_SOON_WINDOW_MS) / 1000, NOW)).toBe('due-soon');
    expect(dueState((NOW + DUE_SOON_WINDOW_MS - 1000) / 1000, NOW)).toBe('due-soon');
    expect(dueState((NOW + HOUR_S * 1000) / 1000, NOW)).toBe('due-soon');
  });

  it('returns overdue exactly at the deadline instant and after it', () => {
    expect(dueState(NOW / 1000, NOW)).toBe('overdue');
    expect(dueState((NOW - 1) / 1000, NOW)).toBe('overdue');
    expect(dueState((NOW - 10 * DAY_S * 1000) / 1000, NOW)).toBe('overdue');
  });
});

describe('formatDueAbsolute', () => {
  it('renders a stable UTC label', () => {
    const due = Date.UTC(2026, 2, 5, 14, 30) / 1000;
    expect(formatDueAbsolute(due)).toBe('5 Mar 2026, 14:30 UTC');
  });

  it('zero-pads day, hour and minute', () => {
    const due = Date.UTC(2026, 11, 3, 4, 5) / 1000;
    expect(formatDueAbsolute(due)).toBe('3 Dec 2026, 04:05 UTC');
  });
});

describe('formatDueRelative', () => {
  it('uses days, hours and minutes for future deadlines', () => {
    expect(formatDueRelative((NOW + 3 * DAY_S * 1000) / 1000, NOW)).toBe('in 3 days');
    expect(formatDueRelative((NOW + 2 * HOUR_S * 1000) / 1000, NOW)).toBe('in 2 hours');
    expect(formatDueRelative((NOW + 45 * MIN_S * 1000) / 1000, NOW)).toBe('in 45 minutes');
  });

  it('uses singular units for one day / hour / minute', () => {
    expect(formatDueRelative((NOW + DAY_S * 1000) / 1000, NOW)).toBe('in 1 day');
    expect(formatDueRelative((NOW + HOUR_S * 1000) / 1000, NOW)).toBe('in 1 hour');
    expect(formatDueRelative((NOW + MIN_S * 1000) / 1000, NOW)).toBe('in 1 minute');
  });

  it('says due now inside one minute either way', () => {
    expect(formatDueRelative((NOW + 30_000) / 1000, NOW)).toBe('due now');
    expect(formatDueRelative((NOW - 30_000) / 1000, NOW)).toBe('due now');
  });

  it('reports how long ago an overdue deadline passed', () => {
    expect(formatDueRelative((NOW - 2 * DAY_S * 1000) / 1000, NOW)).toBe('2 days ago');
    expect(formatDueRelative((NOW - 5 * HOUR_S * 1000) / 1000, NOW)).toBe('5 hours ago');
  });
});

describe('ICS export', () => {
  const STAMP = Date.UTC(2026, 1, 1) / 1000; // 1 Feb 2026 00:00 UTC
  const DUE_A = Date.UTC(2026, 2, 5, 14, 30) / 1000; // 5 Mar 2026 14:30 UTC
  const DUE_B = Date.UTC(2026, 2, 2, 9, 0) / 1000; // 2 Mar 2026 09:00 UTC

  it('escapes RFC 5545 specials in text', () => {
    expect(escapeIcsText('a,b;c\nd')).toBe('a\\,b\\;c\\nd');
    expect(escapeIcsText('back\\slash')).toBe('back\\\\slash');
  });

  it('formats timestamps as UTC basic-format with a trailing Z', () => {
    expect(icsTimestamp(DUE_A)).toBe('20260305T143000Z');
    expect(icsTimestamp(STAMP)).toBe('20260201T000000Z');
  });

  it('renders the full calendar with CRLF endings including the last line', () => {
    const ics = buildMilestoneIcs(
      [{ uid: 'milestone-0-1@talenttrust', title: 'Design', dueAt: DUE_A }],
      STAMP,
    );
    const expected = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TalentTrust//Milestone Due Dates//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:milestone-0-1@talenttrust',
      'DTSTAMP:20260201T000000Z',
      'DTSTART:20260305T143000Z',
      'DTEND:20260305T153000Z',
      'SUMMARY:Design',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n') + '\r\n';
    expect(ics).toBe(expected);
  });

  it('sanitizes and escapes summary and description text', () => {
    const ics = buildMilestoneIcs(
      [{
        uid: 'milestone-0-1@talenttrust',
        title: '=cmd,Danger;two',
        dueAt: DUE_A,
        description: 'line one\nline two',
      }],
      STAMP,
    );
    // Formula-like leading '=' is neutralized by the CSV sanitizer (apostrophe
    // prefix), then commas/semicolons are escaped for the calendar payload.
    expect(ics).toContain('SUMMARY:\'=cmd\\,Danger\\;two');
    expect(ics).toContain('DESCRIPTION:line one\\nline two');
    expect(ics).not.toContain('SUMMARY:=cmd');
  });

  it('keeps multiple events in caller order with unique UIDs', () => {
    const events: MilestoneDueEvent[] = [
      { uid: 'a@t', title: 'A', dueAt: DUE_A },
      { uid: 'b@t', title: 'B', dueAt: DUE_B },
    ];
    const ics = buildMilestoneIcs(events, STAMP);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.indexOf('UID:a@t')).toBeLessThan(ics.indexOf('UID:b@t'));
  });

  it('selects only unreleased future deadlines, sorted by due date', () => {
    const selected = upcomingDueEvents(
      'Website',
      [
        { index: 0, title: 'Past', dueAt: (NOW - DAY_S * 1000) / 1000, released: false },
        { index: 1, title: 'Released', dueAt: (NOW + DAY_S * 1000) / 1000, released: true },
        { index: 2, title: 'None', dueAt: null, released: false },
        { index: 3, title: 'Far', dueAt: (NOW + 30 * DAY_S * 1000) / 1000, released: false },
        { index: 4, title: 'Soon', dueAt: (NOW + HOUR_S * 1000) / 1000, released: false },
      ],
      NOW,
    );
    expect(selected.map((e) => e.title)).toEqual(['Website: Soon', 'Website: Far']);
    expect(selected[0].uid).toContain('milestone-4-');
    expect(selected[0].title).toBe('Website: Soon');
    expect(selected[0].description).toBe('Milestone 5 of Website is due.');
    expect(typeof selected[0].dueAt).toBe('number');
  });
});

describe('downloadIcs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('downloads a text/calendar Blob and revokes the URL', async () => {
    const create = vi.fn((_: Blob) => 'blob:ics');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });

    downloadIcs('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'x.ics');

    const blob = create.mock.calls[0][0];
    expect(blob.type).toBe('text/calendar;charset=utf-8');
    expect(await blob.text()).toBe('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n');
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('x.ics');
    expect(revoke).toHaveBeenCalledWith('blob:ics');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
