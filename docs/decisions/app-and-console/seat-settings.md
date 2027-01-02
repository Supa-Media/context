# App and console — the seat settings panel

## A seat's settings are notes and the chart, changed in one side panel (Dev2, 2026-12-16)

Dev2, 2026-12-16, of the Supa HQ office: "in live mode would love if I could click on a bot to configure it
settings, set its seats/positions etc". Pressing a seat or a bot opens one side panel
(`packages/organization/screens/settings/SeatSettingsPanel.tsx`) that changes:

- **Seats.** Taking a seat writes the position note's `actor:`; leaving one clears it. Before saving it says who
  loses the seat. The picker is the bot picker Sayo picked (UI guide 3, call 2, A): a find box, then the seats in
  groups, vacant first.
- **How a bot runs and whether it is active**: its card's `runs_on:`, `runtime:` and `paused:` lines. A mode that
  needs setting up first (Context running it, a webhook) says to do that on the Bots page.
- **Assistant powers** (mail, obligations, routine, personal) on Acts-for links already in the chart, owners only.
  The person's own seat grants them (`grantedBy`), under the grant-down rule in `assistantPowers.js`.

Nothing is buttons-only: every change is an ordinary `write` of the position note or the bot card, or
`project_authority` configure. `project_authority` `chart` with `seats: true` also returns `held` (the positions on
today's route, `CONTEXT_ORG_CORE_HOLD`) and `cards` (each bot position's one visible card path), for an agent as
for the panel.

**Why the grants are read first.** The note is the seat: its save counts on the next read, whoever made it
([org-chart-is-the-notes](../identity-and-access/org-chart-is-the-notes.md)). The panel reads the owner's grants
before the note write, and an owner's save republishes them over the new positions, so a power left with a vacant
end is dropped and named, because the gateway refuses grants that keep one. Anyone else's save writes the note alone.

**Held seats.** A seat that is, or sits under, one in `CONTEXT_ORG_CORE_HOLD` (Sayo's Product & Growth until his
own yes) is shown and never changed from the panel.

Reversing it costs the page the office and org chart open; `apps/mobile/__tests__/apps/organization/seatSettings.test.ts` and
`apps/mcp/test/positionCards.test.mjs` fail if the grants are taken from the stale view, if held seats become
editable, or if `chart` stops naming cards and held seats.
