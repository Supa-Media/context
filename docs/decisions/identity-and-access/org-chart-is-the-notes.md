# The org chart is the position notes, copied into tables that change with them

*Decided by Dev, 2026-12-20*: "everything should be editable like a regular
note", "allow bots to do whatever they want", and "keep the notes as the source
of truth for the org chart structure, we should not be duplicating state".
*Changed by Dev2, 2026-12-26*, for the copy only: "lets have the table, but
make sure that editing the note also edits the table atomically, we also need
a table for areas, metrics". The notes stay the source of truth.

**The rule.** Who holds which position, who reports to whom and which areas a
position owns come from the notes, as they are now, on every call: the position notes under
`organization/positions/` (`kind`, `actor`, `reports_to`, `title`, `pos`) and
the areas' `about.md` (`position`, `metrics`). The workspace object keeps them
as tables (below) that no caller can write. Whoever can edit a note can change the chart by editing it: the
owner, an editor, a bot or a bot's helper. There is no publish step for seats.

- The gateway reads them through `organizationFiles.js`, as the reader sees
  them; the workspace object reads its own notes' front matter through its
  facts (`workspaceStore/orgChart.js`). Both run one parser,
  `organization/positionsFromNotes.js`, so the two can never disagree about a seat.
- The `ws_decisions` row `chart` keeps only what is not structure: the decision
  grants an owner sets (`links`, `rules`, `authorizedHumans`), who published
  them, and their version. A chart read answers those grants with the seats
  the notes give now; a write of the row drops any seats it is handed.
- The grants apply to the positions as they are now, with no fingerprint of
  the positions they were granted against: a holder change in a note never
  makes the grants stale. A grant naming a position the reader cannot see is
  left out of what that reader gets (`authorityBinding.js` `grantsForFiles`).
- Whoever the notes seat now acts on every open decision, including ones
  opened before a handover (Dev, 2026-12-21: no guardrails he did not ask
  for). A decision's write re-reads the notes just before it lands, so a vote
  checked against a holder who changed mid-call does not land
  (`authorityAction.js` `recheckGrant`).
- When a holder took a seat is history, not structure: `ws_seat_since` keeps
  each seat's holder as last read and when that holder was first read there,
  so a handover starts a new time and the new holder sees none of the former
  holder's role mail (`former-position-holders.md`). Its first read seeds it
  from the seats the chart row used to carry. A seat taken since a bot's last
  check-in gets it the full orient, as a republish used to
  (`orgGuide.js` `orgCheckIn`).
- **The tables** (`organization/object/orgTables.js`): `ws_org_positions`, a row a
  position; `ws_org_areas`, a row an area, the seat it belongs to and its own `position:`;
  `ws_org_metrics`, a row for each metric an area lists. Triggers on the notes'
  rows and on their stored text mark them stale **in the same statement as the
  change**, whatever code made it: a save, a rename, a move, a delete, a tree
  replaced whole. The mark and the change land together or not at all. The save
  then writes the rows again before it ends, and a read that finds the mark
  does so first, so nobody is answered from an older chart. Every object
  writes them again when it starts, so new code never answers from rows an
  older version wrote. They are derived: dropping them loses nothing.
- **The bots' cards are a table too** (`workspaceStore/botCards.js`, `ws_bot_cards`), kept the same way. Finding a card
  went through every file under `bots/`, mail included, each time an object asked who a name is. Who may see a card is
  not in it: the object reads it for itself, and every reader is still judged by the card's note. A card's note is
  named `about.md` in lower case, as the chart's notes are.
- Who may see a position or an area is never in these tables. Every reader is
  judged live: the live office and its replay leave out a position whose note,
  or an area whose page, that reader may not open (`orgChart.js` `seatsSeen`,
  `orgLive.test.mjs`).
- **Showing the chart takes the areas from the tables** (`ask: "orgAreas"`,
  `organization/organizationFiles.js`), in one call. It used to list the areas and
  open each page. A position's note is still opened, because an edit needs its
  exact version. A call that votes, opens a decision or publishes reads the area
  pages themselves. A page the object can't read (sealed, or too long) is
  listed in `ws_org_unread` and opened. The rows answer with `position:` as the
  note says it, and the gateway works out which position that is among the ones
  this reader may see. Handing over the object's own answer would let a position
  they can't see, with the same name, move an area on their chart.
- The text's own change is what marks them, never only the row's version, which
  can lag a save that landed.
- `CONTEXT_ORG_CORE` set to anything but `off` makes `pos:` the permanent id
  inside the object, which does not know its own name; the gateway narrows a
  list of workspace names. Production runs it `on`, where the two agree.

**Why.** On Dec 20, 2026 Linus, a bot, moved the CTO seat to Torvalds by editing
`organization/positions/cto/about.md`. The chart was then a stored snapshot
republished only on an owner's or admin assistant's save, so it kept pinning
`pos-3` to Linus and every CTO inbox lookup Torvalds made was refused. Mirroring
every writer's save into the snapshot (#1089) still kept two copies that could
drift; Dev asked for one.

**Why tables again.** A check-in asked for the chart more than thirty times,
and each time read about 1,600 rows to learn that nothing had changed: on
2026-12-26 that was most of what a check-in read. The 2026-12-20 copy drifted
because only some savers wrote it, and nothing knew it was behind. Here the
database marks the copy on every change, so no saver can forget to.

**What a reversal costs.** A copy that a saver must remember to write brings
back notes and chart drifting apart silently. `orgTables.test.mjs` (each way a
note can change, and a save rolled back), `orgChartFromNotes.test.mjs` (over the real
workspace object) and `seatOnboarding.test.mjs` ("a holder change in a position
note holds on the next call") fail if it is reversed.
