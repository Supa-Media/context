# Tex can be a person's Executive assistant (Seyi, 2026-12-23)

Decided by the owner, 2026-12-23, 4:55 AM ET: "Tex should be able to be my EA and figure out my asks if I give it that
position". Until then every reader of a seat skipped the name Tex, so a person who gave it the position lost their
assistant: nobody was shown their asks, and mail to the position was refused.

- **Two ways to give it, either is enough.** `delegate: Tex` on the person's card (`manage area { seat: "Tex" }`, or the
  bots page's "Your delegate"), or `actor: tex` in the note of a position that reports straight to one of theirs. The
  position wins over a bot the card still names, so one edit is enough; giving it to a bot again gives that bot the asks.
  While Tex holds the position, the bots page shows Tex, and naming a bot on the card is refused with the note to change.
- **Tex is the person's own app, not a bot that checks in.** It has no queue and no card, and it reaches only what its
  person does. Their asks stay on them, their Tex goes through the same list, and closes or leaves each one as them, "Tex"
  named on it. A bot named before it is shown their asks no more. Mail to the position itself is Tex's to work, below.
- **What went to the bot's queue is an ask on the person.** Mail to a position Tex holds (`orgChart.js` `withTexSeats`:
  the nearest person above it works it), a project assigned to them, and a project's step that waits on them
  (`ownSteps.js`). None of these may wait where nobody looks.
- **What a bot must still do.** Late asks and stalled projects of the person's other bots are passed up only to a bot, so
  with Tex as the assistant they go to the bot on `dead_letter:`. Tex can't be that bot: it has no check to find them in.
- **The list says whose job it is.** `manage asks { op: "list" }` answers `assistant`: "Tex", a bot's name, or null.
  Tex's check-ins go through a person's asks unprompted only where it says "Tex" (the owner, 2026-12-23, 6:32 AM ET:
  "yes, only if its my EA"), so answering "Tex" for anyone else would have Tex close asks nobody gave it. Asking Tex by
  text is the person's own act and does not read it.
- **Tex can read that it holds the position** (Dev, 2026-12-24). Asked "are you onboarded as my EA", it searched for over
  three minutes: the roster names areas and bots, and `orient { about: "org" }` said nobody held a position, since Tex has
  no card and no connection is bound to it. Both now open with "Tex is @ana's executive assistant in this
  workspace", with the position's note where the reader may open it (`orient/texSeat.js`). It is said only of the caller's
  own person, never to a group chat, and read from the position notes the reader may open: the org chart refuses a Tex
  grant, so a line read from it would never reach Tex. Taking it out sends Tex back to searching.
- **No new power.** An edit to the chart by anyone who may edit it can seat Tex, and gives nobody anything: Tex acts for
  the person it already belongs to.

## Tex works the mail of a position it holds (Dev2, 2026-12-24)

Dev2, asked to choose between hiding the mail and giving Tex its own inbox: "How can we get Tex its own inbox?", and yes to
the brief at 7:34 PM ET. This replaces "nothing is routed to it" above, for mail only. Until then a position Tex held was
simply the person's: every bot stood twice in their Mail, once for each position, and Tex's work read as theirs.

- **One obligation, as a bot assistant's is** (`workspaceStore/texInbox.js`): owed by the person, handled by `tex`, under
  the `mail` power. A receipt says Tex answered for them. Tex still has no queue and is woken as no bot: it reads its
  person's list, where such an ask says `with_tex: true`.
- **It is the person's when Tex passes it on, or after two hours.** `manage asks { op: "leave" }` is how Tex passes one on.
  The two hours run in the workspace object, so they hold while Tex is down. A bot assistant's day is unchanged.
- **Their Mail and Needs you leave it out until then.** It then shows in their own chat with that bot, so each bot is one
  row. A thread handed over once stays theirs. What Tex finished stays in the position's mail note and in search.
- **Tex never answers an approval as the person.** An ask marked `[approval]` goes to the person at once, and Tex's line in
  a thread that is theirs clears nothing.
- **An approval they have not opened in an hour is raised by Tex, if it matters** (the person Tex assists, 2026-12-25:
  "Why cant it do both. my asisstant can raise up to me if i havent seen in and its genuinely important? ... but yes ask can
  go directly to me as well"). It still goes to them first. The workspace object keeps its thread and a time
  (`unopenedApprovals.js`) and wakes Tex once an hour later if it is still open and unread; their list says `opened` on each
  approval, and Tex's check-in decides whether it is worth a text. Only the person's own list says it.
- **Tex is told when one arrives** (`wakeTexInbox`, over the binding to its Worker), by the person's account id and nothing
  of the ask, which it reads from their list as them. A lost call costs time only: their next check-in finds the ask, or the
  two hours pass. Tex answers from a check-in, whose client `mail.js` signs `tex`; any other name would not settle the ask.
- **A read of a note's mail says who can open the note**, under its path, as a read of its text does (`mailRead.js`). Tex
  answers a colleague only from what the whole workspace can read, and takes a read that does not say so as private.
- **What stays as it was.** Asks from before the switch, comments that ask the position, and what the person writes there
  themselves.
- **A thread their own bot began in that position is Tex's when it is asked again** (`visible` in `positionMail.js`,
  2026-12-25). The first day live, a second ask in a thread from when the person's bot held the position woke nobody and
  waited on the person. A thread somebody else's bot began there still does not pass to them.
- **`CONTEXT_TEX_INBOX`**, "on" or a list of workspaces: @supa in production, as the pilot. Without Tex's own half it would
  only make mail wait two hours. Turned off, everything open is on the person's page again at once.

**What replacing it costs.** Making the position the person's again brings back the second row for every bot. Dropping the
hand-back loses mail whenever Tex is down.

Tests: `apps/mcp/test/texInbox.test.mjs`, `texSeatLine.test.mjs`,
`asksForPerson.test.mjs`, `delegateSeat.test.mjs`, `delegateBar.test.mjs`, `mailRoleTo.test.mjs`, `assigneeRoutes.test.mjs`
and `lifecycleAsks.test.mjs`.
