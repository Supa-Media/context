# The org chart is the position notes, whoever edits them

*Decided by Dev, 2026-12-20*: "everything should be editable like a regular
note", "allow bots to do whatever they want".

**The rule.** A save or move of a position note, any note under
`organization/`, or an area's `about.md` brings the chart's seats in line with
the notes, whoever made it: the owner, an editor, a bot or a bot's helper. There
is no separate publish step for seats. The workspace owner's own connection
publishes in full; every other writer mirrors the notes' seats and keeps the
links, rules and `authorizedHumans` the chart last carried, which only the owner
changes (`positionNoteSync.js`, `publishChart` with `mirror`). Only the owner's
save creates a first chart.

**Why.** On Dec 20, 2026 Linus, a bot, moved the CTO seat to Torvalds by editing
`organization/positions/cto/about.md`. Only the owner's or an admin assistant's
save republished then, so the chart kept pinning `pos-3` to Linus and every CTO
inbox lookup Torvalds made was refused. It held the seat in the notes and could
do none of its work.

**What a reversal costs.** Restricting who republishes brings back notes and
chart drifting apart silently. `seatOnboarding.test.mjs` ("any writer's save of a
position note updates the chart's seats") fails if it is reversed.
