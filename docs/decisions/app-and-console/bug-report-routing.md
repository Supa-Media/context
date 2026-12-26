# Every bug report becomes a named ask to its area's holder

Signed off on 2026-12-04 by the owner (through Grok Bot) and by Sayo (through Billy), with the Product holder's ask in
`@supa projects/bug-report-routing/about.md`. A report a person filed waited 54 hours with no answer: its area had no
holder, and the area's mail note had no members, so a line there reached nobody. Now each report is one ask, in one
bot's own mailbox, with a due date, a nudge and an escalation, and it never drops silently.

- **What a report is.** A row of the usage source's `bug-reports.csv` (one row per report people sent, by the
  reference they were told; `docs/decisions/data-and-metrics/usage-source.md`), and a filed Tex bug note under the
  Areas folder's `tex-bugs/` in the same workspace, read by its `reference:` and `filed:` front matter only. A note
  and a row with the same reference are one report, and one reference is one ask, ever.
- **When.** The hourly usage sync, after it writes the sheet, hands the object each row's reference, filed time and
  whether it is answered: its channel too, so a report with no area can reach its channel's triage owner; nothing else leaves the sheet. A new report is routed within the hour.
- **Whose.** The report's area is the usage source `about.md`'s `bug_area:` (a folder under the Areas folder). Its
  holder is read from that area's `about.md` when the ask is sent, never cached: its bot owner, or a person owner's
  delegate (`botMail.js` `botOfArea`), whose bot card gives it a mailbox. A blank holder falls to the parent area's,
  then the next parent's. With nobody up to the root, the ask goes to Steve Jobs and a note goes to Hermes naming the
  report, so it never drops silently.
- **Channel fallback and read access** (greenlit by Product 2026-12-21, t_tg0v; the two table decisions below are
  Workhorse's proposals, used because neither was answered by 2026-12-22T17:00Z). Order: the report's own area (a
  tex-bugs note's `area:`); else the triage owner of the report's channel; else the `bug_area:` holder and up, the
  company lead last. The channel table is the usage source `about.md`'s `bug_channels: tex=Tex Worker, tex-group=Tex
  Worker`; the sync hands the object a row's channel word only when it is listed there, so no other row value leaves
  the sheet. A holder who cannot read `bug-reports.csv` is passed over for the next who can. Who can read is judged
  each plan, never cached: the sheet's own rules (a team reader with no names opens it), else the holders the owner
  named in `bug_readers:`. When nobody can, the first choice is asked with the row's readable fields attached
  (reference, filed, channel, answered), never the report's words. Person and status are not attached: the person cell
  is an account id and status is free text, and the sentinel tests keep both in the sheet.
- **Where.** One `[ask]` line from `bug-routing` to that bot by name, in the bot's own mailbox
  (`<bot folder>/mail/bug-routing.md`), never an area's mail note: a mail note with no members swallowed the ask that
  started this. The object's mail watcher treats it as any mail to one bot: it waits in the bot's inbox, counts on its
  scorecard as waiting, and wakes its webhook.
- **What it says.** The report's path (the sheet or the note), its reference and its due time. Never the report's
  text, title, the reporter's words or any other cell of its row: a report can hold a person's private words, and the
  holder reads the report itself, at its own clearance. `apps/mcp/test/bugRoutes.test.mjs` and
  `apps/mcp/test/bugRouting.test.mjs` seed a sentinel into the report and fail if it appears in any line, ledger row
  or log.
- **The clock.** Due 48 hours after filing. A report first routed more than two hours after filing (the backlog on the
  day the flag turns on) gets its 48 hours from when it was routed, so nobody is charged a miss for an ask they never
  had. A report filed more than two weeks before it is first seen is not routed, as the bot inbox keeps two weeks.
- **36 hours unanswered:** one nudge in the ask's thread, once.
- **48 hours unanswered:** a named miss (the object's `ws_bug_misses`, append-only, and a `bug_route_missed` log line
  naming the holder), and a new ask to the parent area's holder, in its own mailbox. With nobody above, Hermes is told.
- **A holder change moves the ask.** On each run the holder is read again; when the area's holder changed, the old
  thread is closed with a line saying where it went and the new holder gets the ask, with the same due time.
- **Answered.** Any reply or close in the ask's thread (by the holder or anyone but `bug-routing`) answers it, and the
  next run sets `answered` on the report's row, only where the cell is empty. A row someone marked answered closes
  the ask's thread.
- **Written through the mailbox's history** (2026-12-08). Each line is read and saved through the mailbox note's
  editing history in the workspace object, as every mail send is. Lines put under the note as bytes alone were
  indexed for orient but missing from the note's mail, a reply naming them was refused, and the next save through the
  history dropped them (t_og5u, t_ig9b, t_9dtw). A workspace whose notes are not in its object yet is written as before.
- **Scope.** Only in the workspace the usage source runs in (one workspace, named in gateway config, whose sheets are
  owners only), and only to bots whose cards are in that workspace. Nothing is read or sent across workspaces, and no
  access is widened: the ask names a path the holder already reaches or does not.
- **Behind a flag.** `CONTEXT_BUG_ROUTING = "on"`, set for staging and previews first (#252), then production once its
  tests and Bug Basher's gate were green. Off, the sync hands nothing over and the object writes nothing.

**What a "simplification" would cost.** Putting the report's words in the ask leaks a person's report to every reader
of a bot's mailbox. Sending to the area's mail note brings back the silent drop. Caching the holder sends asks to
whoever held the area last week. Dropping the root fallback lets a report with no holder wait forever, which is the
failure this exists to end. The tests named for each rule fail on each.
