# A review is owed by a position and decided by whoever holds it then

*Decided by Dev2, 2026-12-16*, as SUPA-236 (Position approvals) on the
Organization and Authority shared core (SUPA-228, Step 0). Built and
self-reviewed by the project's owner, approved by Dev2.

**The rule.** A review request names positions (`pos-N`, or a slug alias), a
person's personal sign-off (named by the human position they hold), or a pool
(`any`). Each requirement is one Step 0 obligation, source `review`, owed by
the position (`workspaceStore/obligations.js`). Every call reads the published
chart in the same object turn as its write (`workspaceStore/positionReviews.js`):

- **Handover.** The obligation names the position, not a holder, so a handover
  moves it with no write: the successor sees it at once, the former holder sees
  and signs nothing ([former holders](./former-position-holders.md)).
- **Vacancy.** A vacant position's review is worked by its first held manager.
- **One principal, one vote.** A vote counts per voter per revision, whatever
  positions they hold; a helper is its principal. A retry key returns the same
  receipt and is refused to anyone else.
- **Assistants.** `routine` makes the assistant position one eligible vote of
  its own in a pool, never a stand-in for a named position. Only `personal`
  settles the person's own sign-off, recorded "assistant for person, under
  personal". A reserved review takes no assistant
  ([assistant powers](./assistant-powers.md)).
- **Revisions.** A vote on an older revision is stale. A new revision, posted
  by the requester, reopens what was met; every earlier signature stays,
  attributed to its signer.
- **Holds.** Holds named on the request are independent: approval never clears
  them.
- **Only a decision clears it.** A review obligation clears only with a
  `decide` (a verified vote) or `withdraw` receipt, and those kinds clear no
  mail or comment. Replying "approved", resolving or closing the thread casts
  nothing.
- **Withdrawal.** Only the requester's holder (or its assistant under
  `obligations`) withdraws, and only a review not yet approved or declined.
  Every open obligation, the requester's own after "changes" included, clears
  with a `withdraw` receipt; signatures and holds stay, and later votes and
  revisions are stale. A repeat returns the same answer.
- **Timeouts.** A request may name a policy (`area`, `decision`; the gateway reads
  `organization/policies/<area>/<decision>.md` as the caller, so one it cannot read refuses it) and keeps only its
  name and `escalate_after`. Once the current revision has been pending that long, each unmet position or pool
  requirement is also worked by the nearest held *human* position above the one working it, skipping the requester's
  holder, who never decides their own request. That holder decides it as itself, never through an assistant, and the
  signature records `via: escalation`. The original worker keeps it too. A personal sign-off never escalates,
  waiting approves nothing, changes requested stops the clock and a new revision restarts it. It is worked out on
  every call, like a vacancy, so nothing is scheduled and a chart change takes effect at once (`escalationOf`). A
  held route (`CONTEXT_ORG_CORE_HOLD`) does not escalate.

Errors are bare codes, checked access first, so a caller outside the review
learns nothing of it. The record keeps ids, names, revisions and times only.

**Through MCP.** `project_authority` `request` (`area`, `decision` to ask under a policy), `vote` (id `rv-…`, `under`,
`key`), `revise`, `withdraw` and `read`, and `chart` with `position` lists the reviews the
seat works now (`positionReviews`). The acting principal is the session's own
(the signed-in person, or the bots the connection is bound as); no argument
names another. A bot's helper reads (`chart`, `read`, `simulate`, `owed`) as
the bot that started it, so a bot that works through helpers can see its own
seat; it never publishes, opens, votes or claims (Dev, 2026-12-20).

**In the app.** The older Mail page's Owed tab and Agent Mail's Needs you list each open review obligation by its `rv-` id
and topic (a review is no note, so `owedList.js` lists it by position rather than by a note's clearance). Opening one
shows it in the reading pane (`packages/mail/screens/page/ReviewPane.tsx`; Agent Mail reaches it through
`packages/mail/screens/app/parts/ReviewAsk.tsx` for any ask whose path is an `rv-` id): who it waits on now, the current revision,
separate holds and who signed, and Approve revision N, Request changes and Decline, cast with `vote` as the reader's
own position on the revision read, with a retry key. A refused vote is explained from the review read again (a new
revision, already decided, moved). An `rv-` id is never sent to the note editor (`opensAsDocument` refuses it, which
once showed "This page didn’t load").

**Quorum at publish.** A policy is refused when fewer distinct bots fill its
eligible positions than its bot approvals, counted by bot as votes are, so one
bot in two eligible seats fills one (`authorityChart.js` `quorumReachable`).

**What reversing it costs, and the test.** Copying a review to a holder would
leave it with the former holder after a handover. The acceptance fixture
`apps/mcp/test/fixtures/org-core/supa236-handover.json` runs on the real store
in `apps/mcp/test/positionReviews.test.mjs` and fails at the step that breaks.
