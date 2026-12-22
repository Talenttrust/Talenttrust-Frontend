# OnChainEscrowActions & MilestoneDueEditor

On-chain contract actions panel (fund, release, cancel) plus the milestone due-date workflow: setting deadlines, showing overdue badges, and reclaiming overdue milestones.

## File Locations

- Actions panel: `src/components/onchain/OnChainEscrowActions.tsx`
- Due-date editor: `src/components/onchain/MilestoneDueEditor.tsx`
- Editor tests: `src/components/onchain/__tests__/MilestoneDueEditor.test.tsx`
- Panel tests: `src/components/onchain/__tests__/OnChainEscrowActions.test.tsx`, `OnChainEscrowActions.flow.test.tsx`, `guards.test.ts`
- Contract bindings: `src/lib/stellar/escrow.ts` (`getMilestoneDue`, `getMilestoneDues`, `buildSetMilestoneDueTx`, `buildReclaimOverdueTx`)
- Presentation state and ICS export: `src/lib/milestoneDue.ts`

## Due-date contract surface

| Contract call | Frontend binding | Notes |
|---|---|---|
| `get_milestone_due(id, index)` | `getMilestoneDue` | u64 unix seconds; a void retval decodes to `null` (no deadline) |
| — | `getMilestoneDues(id, count)` | Reads the whole vector; per-milestone failures collapse to `null` so one bad read never blanks the contract view |
| `set_milestone_due(id, dates)` | `buildSetMilestoneDueTx` | Vector of u64 seconds; `null` entries encode as `0` ("no deadline") |
| `reclaim_overdue(id, index)` | `buildReclaimOverdueTx` | Client-only claw-back of one overdue milestone |

## Guards (`computeGuards`)

Pure function exported for tests; takes the escrow, the caller address, the deadline vector and a clock:

- `canFund`, `canReleaseMilestone`, `canCancel` — unchanged from the fund/release/cancel flow.
- `canSetDue` — the client may replace the whole deadline vector while the contract is `Created` or `Funded`.
- `canReclaimMilestone(index)` — the contract is `Funded`, the milestone exists, is unreleased, its deadline has passed, and escrow funds cover its amount.

## MilestoneDueEditor

All-or-nothing editor matching the vector argument: saving is enabled only when every milestone has a date, or every field is cleared (clearing removes all deadlines in one transaction). Partial input keeps the save disabled with an explanatory hint. Inputs are labelled `Due date for milestone N: title`; the component is disabled wholesale while a transaction is in flight. Conversions between unix seconds and `datetime-local` values live in exported pure helpers (`dueToInputValue`, `inputValueToDue`).

## Badges and reclaim flow

Deadlines are loaded alongside the contract and re-read after every confirmed transaction; a 60-second ticker keeps overdue badges honest without a manual refresh. Milestones show `Due <absolute UTC> (<relative>)` chips, and overdue unreleased milestones additionally show an `⚠ Overdue — due …` badge plus a `Reclaim` button that opens an alert dialog (`Confirm reclaim` / `Go back`) before the transaction is built and submitted.

## ICS export

`src/lib/milestoneDue.ts` also builds an RFC 5545 calendar of upcoming deadlines (`buildMilestoneIcs`, `upcomingDueEvents`, `downloadIcs`). Text values are escaped per RFC 5545 and run through the CSV module's formula sanitization first, so a milestone title like `=cmd|'…'!A1` cannot smuggle executable-looking content into the exported file. The timeline renders the download button only when at least one unreleased future deadline exists.
