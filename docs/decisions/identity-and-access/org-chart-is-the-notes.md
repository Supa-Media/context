# The org chart is the position notes, and nothing else

*Decided by Dev, 2026-12-20*: "everything should be editable like a regular
note", "allow bots to do whatever they want", and "keep the notes as the source
of truth for the org chart structure, we should not be duplicating state".

**The rule.** Who holds which position, who reports to whom and which areas a
position owns are read from the notes on every call: the position notes under
`organization/positions/` (`kind`, `actor`, `reports_to`, `title`, `pos`) and
the areas' `about.md` (`position`, `metrics`). No copy of them is stored
anywhere. Whoever can edit a note can change the chart by editing it: the
owner, an editor, a bot or a bot's helper. There is no publish step for seats.

- The gateway reads them through `organizationFiles.js`, as the reader sees
  them; the workspace object reads its own notes' front matter through its
  facts (`workspaceStore/orgChart.js`). Both run one parser,
  `projects/positionsFromNotes.js`, so the two can never disagree about a seat.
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
- The object reads the notes again whenever one's text changed, judged by the
  text's own version (the one its facts compare), never only the row's, which
  can lag a save that landed (`orgChart.js` `seatsFromNotes`).
- `CONTEXT_ORG_CORE` set to anything but `off` makes `pos:` the permanent id
  inside the object, which does not know its own name; the gateway narrows a
  list of workspace names. Production runs it `on`, where the two agree.

**Why.** On Dec 20, 2026 Linus, a bot, moved the CTO seat to Torvalds by editing
`organization/positions/cto/about.md`. The chart was then a stored snapshot
republished only on an owner's or admin assistant's save, so it kept pinning
`pos-3` to Linus and every CTO inbox lookup Torvalds made was refused. Mirroring
every writer's save into the snapshot (#1089) still kept two copies that could
drift; Dev asked for one.

**What a reversal costs.** A stored copy of the seats brings back notes and
chart drifting apart silently. `orgChartFromNotes.test.mjs` (over the real
workspace object) and `seatOnboarding.test.mjs` ("a holder change in a position
note holds on the next call") fail if it is reversed.
