# The Context usage source

*Decided by the owner, 2026-11-25: the area metrics plan (Active humans,
Returning users, Weekly texters, writers and callers, New actives, Day-1
active, First text p95, Texts answered, Orient p50, Fetch p50, Request
errors, Search p95, Call success), "we should get started on these metrics
asap", and, on where the rows go, "Only @supa, named in gateway config".*

- **Context-wide, into one workspace.** These metrics count every person
  using Context, so the rows come from all of Context and land in the one
  workspace the gateway's config names (`USAGE_WORKSPACE`, a slug, in
  `apps/mcp/wrangler.toml`; unset means none). Arming it (Sync now on its
  page) is refused in any other workspace, and by anyone but an owner there.
  It is a source folder like any other (`data/usage/`, `source: usage`).
- **Owners only, checked every run.** Every sheet it writes in its folder must
  be `private`, by both the member and the guest rendering, and under no
  sealed folder. A sheet or folder loosened later stops the source before
  anything is read, so a wider setting never publishes a row.
- **Nobody can tell who a row is.** A person is 16 hex of HMAC-SHA-256 over
  their account id, under a key derived from the root the gateway's
  `SEARCH_QUALITY_KEY` object keeps (`apps/mcp/src/usage/person.js`), never
  `GATEWAY_SECRET`, which the control plane holds. The control plane keeps the
  MAC, not the account (`usagePeopleDaily`, one row per person per day, 90
  days); the account ids it hands the gateway for texts and sign-ups are
  MAC'd before anything is written. Deleting that object rotates every id.
- **What each sheet holds.** `activity.csv` (one row per person-day: texted,
  wrote, called, `active` = texted or wrote, `returning` = active that day
  and on another day in the 7 before, so a day with only an AI client's call
  is neither and Returning users never passes 100%; 90 days), `sign-ups.csv` (one row per person: day,
  channel, `day1_active` = active that day or the next, and `ref`, the
  first touch's `ref` parameter cleaned to a short token such as
  `x-contextdotlc` (never a URL or another query key; empty for an account
  made before it shipped, nothing backfilled; Billy, 2026-12-01), `ai_day1`,
  `ai_minutes` and `staff` (below); 400 days),
  `tex-replies.csv` (one row per answered text with the seconds to its first
  bubble, and one per text a turn failed to answer; 30 days) and `calls.csv`
  (one row per sampled MCP tool call: tool, ms, ok, the client's product name
  and Analytics Engine's sample weight; **8 days, not the plan's 30**: its
  metrics read the last 7, and at 14 it passed a sheet's 50,000 rows on
  2026-12-04; the cap holds a sheet back whole, never cut short, so the
  window is what keeps it under; Tex Worker, 2026-12-08).
- **Tex's tool calls, the Tool failures area's live reading** (Seyi, 2026-12-08: "wire up the metric to have a
  realtime data source and not rely on you doing a routine"; shape agreed with Tex Worker, the area's owner, in
  @supa t_15bm). `tex-tool-calls.csv` holds one row per tool call a turn logged (a held call left out) and one per
  failure, counted from the same `agentTurns` and `mcpToolFailures` rows `tex_dev tool_stats` reads and split by its
  rules (`apps/convex/functions/lib/adminFns/texToolCallRows.ts`): a call is `allowed` 1, a refusal tool_stats takes
  off the allowed calls (not this turn, not held) is `allowed` -1, any other failure is `failed` 1. So over any
  window `sum(failed) / sum(allowed)` is tool_stats' `allowedFailed / allowedCalls`, and the metric reads it over
  `1 days`, a rolling 24 hours, beside `sum(allowed)` so a quiet night can't pass for a good one; a Convex test holds
  the two equal (`__tests__/texToolCallRows.test.ts`). 8 days kept. Each run asks for them only once the sheet is
  there, from two hours before its newest row, so an hourly run reads a few hours of turns, not days.
  `tex-tool-calls-daily.csv` is the daily snapshot the sync writes itself: one row per whole UTC day (allowed calls,
  allowed failures, their share), kept 400 days. Both sheets are optional and owners only, like the rest. A tool's
  name and two counts per row: no argument, reason or person.
- **One sheet past the cap holds back only itself** (2026-12-08): the run
  still writes every sheet that fits, routes the bug reports, and answers
  failed naming the sheet it held back. Before, the first refusal stopped the
  run, and from 2026-12-04 to 12-08 `calls.csv` kept every sheet after it,
  `bug-reports.csv` and its routing included, from being written.
- **A run reads back over what the sync missed** (2026-12-08): two days
  once the sheets have rows, or further, from the earliest of the last good
  sync, `activity.csv`'s newest day, and the day before the latest run of
  days it has no rows for (so a gap is still found after a good run has
  written past it), never more than 30 days. Reading two days alone left the
  rows of 2026-12-04 to 12-06 unwritten for good.
- **A stuck sync tells a person** (2026-12-08): the second failed run in a
  row mails the holder of `bug_area` (or the nearest holder above it) one
  note through bug routing's mailbox (`src/data/sync/usageAlert.js`); a run
  after that which still fails sends nothing more, and a good run starts the
  count again. Off with bug routing. From 2026-12-04 to 12-08 the sync failed
  every hour and only its page said so.
- **Test users are left out** (Dev, 2026-12-07): the export names them only in `testPeople`, and the run drops every
  row of theirs from every sheet, older rows included
  ([test-users](../app-and-console/test-users.md)).
- **Staff are marked, not dropped** (Sayo through Billy, 2026-12-08, SUPA-188: Active humans counted our own team
  and test accounts). The export names every staff, test and synthetic account in `staffPeople`
  (`apps/convex/functions/lib/staffAccounts.ts`): a verified `ADMIN_EMAILS` address (Tex's developers are among
  them), a fictional 555-01XX sign-in or texting number, or the staging sign-up check's `signup<letters>` handle. Since
  2026-12-24 (SUPA-364) also a staff address plus a "+tag", a listed reviewer or test address, and an account staff
  archived ([test-users](../app-and-console/test-users.md)), so past counts drop a little. The
  run sets `staff` to 1 on every `activity.csv` row of theirs, older rows included, and 0 on the rest, every run, so
  Active humans keeps counting everyone and Active humans (non-staff) reads `active = 1 and staff = 0`. Test users
  are still dropped as above; the mark covers who is left.
- **A sign-up's first AI connection** (SUPA-349, approved 2026-12-24 by Steve Jobs and Urkel). The export's `firstDay`
  lists each account made in the last 31 days and when it first connected an AI app, if within 24 hours: a grant of a
  client registered through OAuth, never `context_*` (the app, Tex, the bot runner), and one revoked since still counts
  (`apps/convex/functions/lib/firstDayConnections.ts`). Which app is never exported. `sign-ups.csv` gets `ai_day1` (1,
  0, or empty while the 24 hours run, even for somebody who has connected already), `ai_minutes` for those who did,
  and `staff`. The share is
  `count(person where ai_day1 = 1 and staff = 0) / count(person where ai_day1 >= 0 and staff = 0)`; asking for
  `ai_day1 >= 0` leaves out the accounts still in their first day and the rows older than the export reaches.
- **The console's Active people page names who the count counts** (SUPA-188), without turning a sheet's id back
  into an account: it reads the same two facts by account id instead, a person's own texts (1:1 and in group chats,
  `agentTurnMarks`) and the gateway's `person-note` points made by the app (the same `create_note`/`update_note` saves `usagePeopleDaily`
  marks as `wrote`), drops test users and marks staff with the same `staffUserIds`
  (`apps/convex/functions/lib/adminFns/activePeople.ts`). Left out, its 7-day count is Active humans (non-staff).
  Its window reaches back 30 days, as far as turn marks are kept.
- **Where each fact comes from, and nothing new where something exists.**
  Texted: a person's own 1:1 texts, already `agentTurnMarks` in their personal
  workspace, and their texts in a group chat (below). Wrote: the app's own saves (`update_note`, `create_note` by the
  console), marked behind the response. Called: any tool call by a client that
  is not the app or Tex. Calls and replies: the gateway's Analytics Engine
  points, read by the control plane with the staff stats' token. `ok` is the
  request answering without a server failure; a tool that answers with an
  error still reads ok.
- **A text in a group chat counts as texting** (Dev2, 2026-12-31: "if users aren't texting tex 1:1 but they are
  texting in groupchats it technically doesn't show them as active right?"). The metric notes always said so, but until
  then only 1:1 texts were read. A group turn and its grant can't say who texted: a job's report, a check-in or an
  invited person's text can run on a member's grant. So the token minted for an account holder's own text is noted on
  their grant, and the finished turn that ran on it names them on its mark
  (`agentTurnMarks.texter`, `apps/convex/functions/lib/groupTexter.ts`). The export (`groupTexts`: an account and a
  time, never the chat) and the console read that mark. Guests, routines, check-ins, a job's report and Lab chats never
  count, and neither does being in a group without texting. Tex reads nearly every text in a group it is set up in, so a
  text there counts even when it wasn't addressed to Tex. Turns from before it shipped name nobody, so the 7-day counts
  are whole a week after. Everything read from `texted` moves with it: weekly texters, returning, first-day and cohort
  counts, and the public number of people who texted Tex on tex.lc.
  A mark keeps the account id for the 30 days marks are kept, also after the account is deleted; every reader leaves a
  deleted account out. To undo this, keep the two optional fields in the schema: stored rows hold them.
- **What the first week could and could not fill.** Texted, Tex replies and
  calls go back as far as those records do (30 days of turns). Wrote and
  called start the day this shipped: rebuilding them would mean reading every
  customer's editing history, which the usage source never does.

- **`staff` on the older rows of `sign-ups.csv`** (Growth lead, 2026-12-24, SUPA-347; blank rather than 0, the DevOps
  lead). An account the export lists (the last 31 days') is marked 1 or 0 every run. An older row becomes 1 when its
  person is on today's staff list, and otherwise keeps what it holds: blank means nobody could judge it, and a staff
  account deleted since keeps its 1. So `staff = 0` counts only the judged rows.

## Weekly sign-up cohorts in the same source

*Approved by the CTO and the DevOps lead, 2026-12-24 (@supa SUPA-350): who comes back, by the week they signed up.*

- **One row per sign-up week, product and channel, in `cohorts.csv`**, worked out by the run from `sign-ups.csv` and
  `activity.csv` (`apps/mcp/src/data/sync/usageCohorts.js`), so the control plane is asked for nothing new. Columns:
  `id`, `week` (its Monday, UTC), `product` (`tex` for the `tex` channel, else `context`), `channel` (`unknown` when
  blank), `signed_up`, `day1_active`, `week2_active`, `week2_percent`, `week4_active`, `week4_percent`.
- **Came back** is texting Tex or writing in the app on any of days 8 to 14 (week 2) or 22 to 28 (week 4) after the
  sign-up day. Staff and synthetic accounts (`staff` 1) are left out, test users as everywhere; a
  blank `staff` is counted.
- **Never a small count.** Under 5 people, zero included, a count reads `<5`, and a percentage is written only when both
  its counts are at least 5. There is no total row: a total less its other rows would give a hidden one back.
- **Empty until it is fair.** A cell stays empty until everyone who signed up that week has had those days in full.
  It stays empty for good when those days began before the app's saves were recorded (the first `wrote` or `called` day in
  `activity.csv`), so a week nobody was watching never reads as a week nobody came back.
- **Worked out whole every run**, not merged, so a group nobody is in any more (a channel put right, an account now
  staff) leaves. A week is counted only while every day of it is inside the 400 days both sheets keep.
- **Owners only and optional**, like the rest: removing `cohorts.csv` is its off switch.

**What a simplification would cost.** Merging the rows instead of rewriting them leaves a stale group beside its
correction, counted twice. Adding a total row, or a percentage beside `<5`, names a hidden count. Test:
`apps/mcp/test/dataSyncUsageCohorts.test.mjs`.

## Active humans as totals alone

*Proposed 2026-12-27, on Sayo's "make it so my assistant can do this stuff": a bot's run never reads private notes
(`apps/convex/functions/lib/botRunGrants.ts`), so no cloud bot could read the company goal from `activity.csv`.*

- **One row per UTC day, in `data/usage-counts/active.csv`**: `day`, `read_at`, `active` and `active_non_staff` over
  that day and the 6 before, as the two Active humans metrics count them. No person, channel or flag.
- **Every day the run holds activity for, reconciled each run**: a missed day or a cut export is filled or corrected by
  the next full run, and a corrected past row (a test account dropped, a staff mark changed) is rewritten. A row whose
  counts didn't change keeps its `read_at`, so an unchanged run writes nothing and records no audit entry.
- **Outside `data/usage/`**, which stays owners only whole. The team reads this one; that is its purpose.
- **Optional and off until the sheet is made**; removing it turns it off. The usage sheets and who opens them don't
  change, and no bot gains private reading.
- **Anything beyond the sheets below goes back for a privacy review**: another column, a finer split or a shorter
  window.

Test: `apps/mcp/test/dataSyncUsageCounts.test.mjs`.

## Team-readable usage aggregates

*Approved by the owner on 2026-12-30 (relayed to the CTO by Product & Growth, @supa SUPA-498): publish team-safe
aggregate totals in `data/usage-counts/`, including read times and `<5` for small groups, while `data/usage/` stays
owners only.*

The hourly usage sync also writes these optional sheets in `data/usage-counts/`, beside `active.csv`. Each sheet is
off until somebody makes it and removing it turns it off. Every destination is checked team-only by both the member
and guest renderings before a write, and a wider sheet is refused. No person id and no raw sheet is copied here. Each
row carries `read_at`, the run's read time; a row whose values did not change keeps its `read_at` and writes nothing.

**Keeping `<5` groups hidden across sheets.** `signup-refs.csv`, `signup-sources.csv` and the `signed_up` column of
`cohorts.csv` all count the same sign-up rows (the cohort sheet leaves out `staff` 1; with no `staff` 1 all three sum
to the same people), so masking each cell alone cannot stop the sheets being differenced against each other. When two
or more of those grouped sheets are published and any of them hides a group under 5 (or a cohort week whose
`signed_up` is still empty because the week is not over), each published grouped sheet also leaves **one whole row's
count cells blank**, chosen by a fixed label rule that does not depend on the counts:

- `signup-refs.csv` chooses its first row that is not `reddit` or `reddit-community` (so the named Reddit rows stay
  whenever any other ref row exists), else its first named row.
- `signup-sources.csv` chooses its `unknown` channel row if it has one, else its first row.
- `cohorts.csv` chooses its first row and blanks its whole count/percent block: `signed_up`, `day1_active`,
  `week2_active`, `week2_percent`, `week4_active` and `week4_percent`. A shown active count or percentage beside a blank
  `signed_up` would bound or recover it (`percent = round(active / signed_up * 100)`), defeating the suppression.

`cohorts.csv` and `signup-sources.csv` share a total for every product/channel: a channel's cohort weeks sum to its
source row. So when both are published, each product/channel that has a hidden cohort group, or a blanked cohort row,
also has its **whole `signup-sources.csv` row blanked**; and any channel whose source row is blanked without a hidden
cohort row has one of its cohort rows blanked too (the first sorted id in that channel). Neither the channel total nor
a blank cell can then be derived from the other sheet, and no channel's hidden week can be subtracted out.

A blank cell is suppressed and carries **no bound**: its group's count could be anything, and a suppressed row
publishes no derived active or percentage cell that would bound or recover it, so no published sheet gives a total or
an upper bound that another sheet can subtract its rows from to name a hidden group. When only one grouped
sign-up sheet is published there is no sibling partition to difference it against and only its `<5` masking applies.
This complementary suppression changes what a draft head published: the approved aggregates and columns are unchanged,
but rows of a published grouped sheet can read blank instead of their count or `<5` while another grouped sheet has a
hidden group.

- **`daily.csv`** (`day`, `read_at`, `sign_ups`, `sign_ups_non_staff`, `active`, `active_non_staff`): one row per UTC
  day for the last 30 days, worked out whole each run (older rows drop). When any grouped sign-up sheet (`signup-refs.csv`,
  `signup-sources.csv`, `cohorts.csv`) is published, both sign-up columns are left **blank on every row** of the
  30-day window, not only on days a hidden group signed up: the pattern of blank days itself dates a hidden group and
  bounds its count. Only when no grouped sign-up sheet is published do the sign-up columns show counts, under 5 as
  `<5`. The active columns are exact same-day distinct active counts (texted or wrote that UTC day), everyone and
  non-staff; they are **not** the rolling 7-day totals of `active.csv`, and a consumer must not join the two on `day`.
- **`signup-refs.csv`** (`ref`, `read_at`, `sign_ups`, `sign_ups_non_staff`): sign-ups by their first-touch `ref`
  token, including `reddit` and `reddit-community` (always named, even under 5) and every other valid token; a blank or
  invalid token is `(none)`. Counts are over every sign-up row the sheet keeps (up to 400 days). No total row; counts
  under 5 read `<5`, and each suppressed row reads blank as described above.
- **`signup-sources.csv`** (`id`, `product`, `channel`, `read_at`, `sign_ups`, `sign_ups_non_staff`): sign-ups by
  product (`tex` for the `tex` channel, else `context`) and channel (`unknown` when blank or not a known channel), over
  the same rows. No total row; counts under 5 read `<5`, and each suppressed row reads blank as described above.
- **`cohorts.csv`** (`id`, `week`, `product`, `channel`, `read_at`, `signed_up`, `day1_active`, `week2_active`,
  `week2_percent`, `week4_active`, `week4_percent`): the weekly sign-up cohorts from `usageCohorts.js` with `read_at`,
  rewritten whole each run; counts under 5 read `<5` and a percentage is shown only when both its counts are at least
  5. No total row; each suppressed row blanks its whole count/percent block (`signed_up`, `day1_active`,
  `week2_active`, `week2_percent`, `week4_active`, `week4_percent`) as described above.
- **`returning.csv`** (`day`, `read_at`, `returning`, `returning_non_staff`): people with a `returning` 1 row on that
  UTC day or any of the 6 before, everyone and non-staff, rolling like `active.csv`; counts under 5 read `<5`.
- **`guest-conversions.csv`** (`start`, `read_at`, `own_chat`): group-chat guests who texted Tex 1:1 within 7 days of
  their first day in each three-week stretch, the same three-week total as `guest-chats-3-weeks.csv`; counts under 5
  read `<5`. It is built from every row the owners-only `guest-chats-3-weeks.csv` holds after the run (including a due
  row just written), so a team sheet made after an owners-only row exists is backfilled, and a failed team write is
  retried from the owners-only row on the next run. No weekly `guests` or `own_chat` is published beside it, because a
  total beside small weekly counts would let them be recovered. It is not written from a run in which `guest-chats.csv`
  or `guest-chats-3-weeks.csv` was held back, consistent with the other sheets that depend on a usage sheet.

**One transaction for the grouped sign-up sheets and `daily.csv`.** The grouped sign-up sheets and `daily.csv` are
published together: `daily.csv` is written first, and a refusal or write failure in any of them rolls back the sheets
already written in that run, each only over the version this run wrote (a newer edit is left as it is and reported,
and if a rollback itself fails, `daily.csv` is left as written without numeric sign-up counts rather than restored to
a stale one). A failed grouped write is re-read before rollback: if it landed despite the error it is rolled back too,
and if that cannot be confirmed `daily.csv` is left blank rather than restored to numeric sign-up counts. When `daily.csv` is made but cannot be refreshed — activity or sign-ups was held back, or its
destination was refused — the grouped sign-up sheets are not written either, and the run says so. A made grouped
sign-up sheet that cannot be refreshed (its source was held back) blocks all grouped and daily writes the same way,
so the published grouped set never mixes fresh and stale sheets. This rolls back a failure within a run; it is not
crash-atomic, so a crash between puts can leave a mixed grouped set that a later run holds until the source recovers.

Staff are left out of every `*_non_staff` column and the cohort counts (`cohorts.csv` still counts a blank staff mark,
as its section below says); a blank staff mark counts in the everyone totals (`daily.csv`, `signup-refs.csv`,
`signup-sources.csv`, cohort `signed_up`) and never in a `*_non_staff` column. The panels and counts are for the team,
never a public page, website publish or share link. A further column, split or finer time step needs a new privacy
review. Tests: `apps/mcp/test/dataSyncUsageCounts.test.mjs`,
`apps/mcp/test/dataSyncUsageAggregates.test.mjs`,
`apps/mcp/test/dataSyncUsageAggregatesRollback.test.mjs`.

## Group-chat guests who start their own chat, in the same source

*Approved by the DevOps lead and the CTO, 2026-12-24 (@supa SUPA-348): whether meeting Tex in somebody else's group
chat brings people to Tex.*

- **One row per week, in `guest-chats.csv`**: `week` (its Monday, UTC), `guests` (different guests whose texts made Tex
  start working in a group that week) and `final` (1 once the 7 days after that week are over). It also wrote
  `own_chat` until the total below replaced it.
- **`guests` is not "guests who tagged Tex"** (corrected 2026-12-24; what is counted did not change). In a group Tex is
  set up in, nearly every text starts a turn, tagged or not, and a turn that says nothing is still recorded. So
  `guests` is the most who could have asked Tex something, and nothing divided by it is a conversion rate.
- **Counted in the control plane, where the numbers stay** (`apps/convex/functions/lib/guestOwnChats.ts`). A guest is
  known only by the phone number in `textGroupUsage`; the count joins it to the account that number is linked to and
  that account's 1:1 turn marks. The answer is a week and two counts: no number, hash, account id, chat or name, not even
  the MAC other sheets carry. Nothing is stored for it, not even an index, since Convex keeps sign-in only
  ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)): the export reads the usage of the chats seen in
  those weeks. When `textGroupUsage` leaves Convex, this count leaves with it.
- **Never a small count** (the CTO, 2026-12-24): under 5, zero included, the control plane answers null and the sheet
  reads `<5`, so the small number itself never leaves.
- **This week and the three before, each run**: a 1:1 turn's mark is kept 30 days. Older weeks keep their last row.
- **Left out:** staff, test and synthetic accounts, and fictional 555-01XX numbers. A guest who unlinks their number
  before the week is final reads as not having started a chat.
- **It never costs the other sheets.** Convex allows one query 4,096 `db.get` and `db.query` calls and refuses all of it
  past that. The count runs last and stops at 3,800, the export's own calls included. The week it stops in and those
  after it are not answered, so they keep the row they had.
- **A cut count never writes a low number** (the Growth lead, 2026-12-24). It also stops at 2,000 chats or 5,000 usage
  rows; what is left unread can belong to any week, so then no week is answered and every row stays as it was. A cut
  guest count alone leaves the run partial, not failed, so the other sheets are not read further back and no stuck-sync
  notice goes out. The run does not say the next one reads the rest: each starts again from the newest chats.
- **Owners only and optional.** The run asks for the count only while the sheet is there, so removing
  `guest-chats.csv` turns it off on both sides.

**How many start their own chat is one total over three weeks** (approved by the CTO and Tex Worker, with a privacy
review before building, 2026-12-24). A week's number read `<5` every time, so it said nothing.

- **One row per three weeks, in `guest-chats-3-weeks.csv`**: `start` (a Monday, UTC) and `own_chat` (different guests
  who texted Tex 1:1 from their first day in the three weeks to 7 days after it, or `<5`). No `guests` column.
- **Three weeks, not four**: a 1:1 turn's mark is deleted after 30 days. Three weeks and 7 days end on day 28; four
  would end on day 35, with the first days' marks gone and nothing to say so.
- **Written once, on day 28 or 29, on dates fixed in the code** (`FIRST_STRETCH`, then every 21 days). One missed or
  held back is never made up. The dates are never worked out from the sheet, since the app makes a missing sheet again,
  empty, and totals that share a day could be subtracted.
- **The weekly sheet no longer writes `own_chat`**, because weeks shown beside a total give away the hidden ones. The
  column is out of the source's list, not sent empty: the merge would write the blanks over the old values, which stay.
- **No total beside a week that can't be checked or shows its own number**: none is written if `guest-chats.csv` is
  missing or lacks one of the three weeks, if a week shows an `own_chat` of 5 or more, or if a week up to
  `LAST_WEEKLY_OWN_CHAT` has none.
- **Cut by a limit, no total is answered.** It runs after the weekly count, on the calls and rows that one left.
- **What stays possible, and was accepted while the sheet is owners only:** a very high total can show that a week
  reading `<5` was not zero, or was 4. Never who. If more people can open the sheet, or a total is shown to anyone but
  owners, it goes back for a privacy review. So does any change to what is read.

**What a simplification would cost.** Exporting the guests for the gateway to count sends phone numbers, or ids that
stand for them, out of the control plane. Hiding small counts only in the gateway sends them out first. Tests:
`apps/convex/__tests__/guestOwnChats.test.ts`, `apps/mcp/test/dataSyncUsageGuestChats.test.mjs`.

## The app's own vitals in the same source

*Decided 2026-11-25, on the owner's pick of the recommended option: the app
reports Start time, Load time and Clean sessions itself rather than reading
them out of Sentry.*

- **One row per session per kind, in `app.csv`** beside the other sheets, so
  it inherits every check above. Columns: `id` (`<session>:<kind>`), `at`,
  `platform` (web, desktop, ios, android), `kind`, `ms`, `session`; 30 days.
- **What a session is.** One launch of the app, named by 16 random hex the app
  makes at launch (`apps/mobile/features/observability/vitals.ts`). It names
  nobody: the control plane's `appVitals` table keeps no account, device,
  screen or error text, and deletes rows after 30 days.
- **The kinds.** `session` (it happened), `start` on a phone or `load` in a
  browser or the desktop shell (milliseconds to the first frame: since the
  page was asked for in a browser, since the app's code began on a phone, so
  a phone's number reads a little short), and `error` (the session reached
  `reportError` at least once). Clean sessions is one minus sessions with an
  error over all sessions.
- **Only with Crash reports on, and only signed in.** Off, the app notes
  nothing; signed out, nothing is sent. The control plane keeps one row per
  session per kind and 40 a person an hour, so a loop cannot fill the sheet.

## Bug reports in the same source

*Decided 2026-11-25, on the owner's "ship user reported bugs going into a
sheet overnight, either through tex or in the app".*

- **One row per report, in `bug-reports.csv`** beside the other sheets,
  so it inherits every check above: the named workspace only, armed by an
  owner, owners only by both renderings, re-checked every run. Columns:
  `reference`, `filed`, `person`, `channel`, `status`, `answered`. `status`
  and `answered` (when the person first heard back) are the team's: a run
  adds a row open and unanswered and never writes over either. `answered`
  was added 2026-12-01 for User Feedback's 2-day replies, which reads
  `answered - filed` per row; an older sheet gains it empty. It also fills
  itself (Billy, 2026-12-01: "so nobody has to hand-set it"): the control
  plane stamps a report's `answeredAt` once, when a reply first reached the
  person (`feedback.markFeedbackAnswered`, never from a client), the export
  carries it, and a run copies it into `answered` only while that cell is
  empty (`fillColumns`), so a date the team typed always stays. A report
  answered inside the window is exported again though filed before it.
- **Answering a report** (Billy, 2026-12-01, the privacy call; Architect,
  2026-12-01, option B for delivery). Staff answer one report by reference
  with `send` action `answer_report` (staff only, held for a person's yes to
  the exact reply, shown as the report's reference, never a number). The
  control plane keeps the reply on the report's receipt (`answerText`, one
  line, at most 600 characters) only until the reporter's own check-in
  collects it (`tex_control` ops `reportAnswers` and `reportAnswered`, the
  check-in's grant alone) and appends it to their `tex/attention/` log as a
  waiting ping keyed by the reference, which the usual delivery texts as data.
  The acknowledgement drops the reply and stamps `answeredAt` once; a reply
  not collected in fourteen days is dropped unsent and the report stays
  unanswered. One answer per report. The reply is never logged, audited or
  mailed: audit rows carry the reference only
  (`apps/convex/functions/lib/feedback/answers.ts`). A report from staff or an
  internal one is closed with `text: false` (Billy, 2026-12-01): it is stamped
  answered at once, nobody is texted, and so nothing waits for a yes.
- **Which reports.** Every report sent through the one intake
  (`lib/feedback/deliver.ts`): the app's bug button (`app`), a text to Tex
  (`tex`), Tex in a group chat (`tex-group`) and another AI's
  `report_problem` (`agent`). A report about content (`functions/reports.ts`)
  is not a bug and never listed. The receipt the intake already keeps for the
  daily budget now carries that one word (`channel`); receipts made before it
  carry none and are not listed (the hand-kept `data/feedback/reports.csv`
  covers those).
- **No words of the report.** A row holds the reference the person was told
  (the Tex bug note's `reference:`, or the app's Sentry event id), the time,
  the person MAC shared with `activity.csv`, and the channel. The report
  itself stays where it was filed: a Tex bug note readable by the pinned
  workspace's members, or Sentry. Who reads the sheet (the usage workspace's
  owners) is not provably within who reads the report, so a summary or a
  path, whose name carries the report's first words, is left out until that
  is checked per row.
- **`status` is the team's.** A new row says `open`; a run never writes over
  it (`mergeSynced`'s `handColumns`), so triage edits in the sheet stay.
- **Backfill.** The sheet's first run reaches back 30 days on its own
  (`bugsSince`), as far as receipts are kept.

**What a simplification would cost.** Keying a row by account id, or by a MAC
under `GATEWAY_SECRET`, lets the control plane or a sheet reader name the
person. Checking visibility only when armed lets a later setting publish the
rows. Letting any owner arm it gives every workspace everyone's activity.
Listing a bug report's text or note path in the sheet would hand it to
owners who may not read the report. Tests: `apps/mcp/test/dataSyncUsage.test.mjs`,
`apps/convex/__tests__/usagePeople.test.ts`.

## Connector call outcomes in the same source

*Call success (target 99%) was in the owner's area metrics plan of
2026-11-25; its rows were added 2026-11-29, after a hand reading of 58% on
2026-11-28 had no sheet behind it.*

- **One row per outbound connector call, in `connector-calls.csv`**,
  beside the other sheets, so it inherits every check above: the named
  workspace only, armed by an owner, owners only by both renderings,
  re-checked every run, and no sealed folder. Columns: `id`, `at`, `tool`,
  `action`, `ok`, `cause`, `client`, `surface`, `weight`; 14 days.
- **Which calls.** Every `send` action but `notify`, by its v2 name or its
  legacy tool name (the catalog in `apps/mcp/src/mcp/connectorCalls.js`); not
  fetch, write, search or orient. From an AI client (`surface` mcp) and from
  Tex (`surface` tex). The gateway writes one `connector:<tool>:<action>`
  point per request, alone, to a dataset of its own, `connector_calls`
  (binding `CONNECTOR_CALLS`, `_staging` and `_preview` twins), and the
  control plane reads them with the staff stats' token, as it reads the
  calls.
- **Unsampled, and why (2026-11-30).** The point first rode in `mcp_entry`
  among up to 240 timing points of its request. Analytics Engine samples at
  write time when points arrive too fast into one index, and a request that
  writes hundreds is what it samples, so each point of one request was kept
  or dropped on its own and weighted 1 to 6. Production showed it: the
  sheet's 3 rows (refused ×3, refused ×3, ok ×1) read 14% for what were 4
  real `send:api` calls, one of them with no connector row at all, and Tex's
  one `google_chat` call of 2026-11-29 left none. Tex makes one or two
  connector calls a day, so a sampled source cannot say whether it meets
  99%. One point per call into a dataset nothing else writes is far below
  where sampling starts, so its `_sample_interval` is 1. The reader still
  takes `_sample_interval` as each row's weight, so read-time sampling of a
  large query, or any write sampling that does happen, is counted rather
  than hidden. Rows before this change's deploy came from the sampled
  `mcp_entry` source (the three of 2026-11-29 among them); the new dataset
  starts empty at the deploy and nothing older is copied into it. The
  sheet keeps those earlier rows until its 14 days age them out, so a
  reading that spans the deploy mixes the two sources.
- **What counts.** `ok` is 1 when the call did its job. A held call (waiting
  for the person's yes, cause `held`) counts as ok: it is waiting, not
  failing. A refusal (the tool answered an error, `refused`), a JSON-RPC
  error (`thrown`) and a 5xx are 0, and the cause says which; a call that
  succeeded has no cause. Causes are a closed set, and anything else reads
  `other`. The cause is read from the tool result's `isError` and `held`
  flags only, never its words.
- **`calls.csv`'s `ok` keeps its meaning**: the request answered without a
  server failure. Request errors is measured on it, so a refused connector
  call stays an answered request there.
- **An optional sheet.** It was added after the source was armed, so a
  deployment whose owners have not made it yet still runs its other sheets.
  A missing `connector-calls.csv` is skipped (no read, no write) and the run
  comes back `partial`, not `ok`, and says so, with the columns to make it.
  This holds for every optional sheet. One removed on purpose to turn its
  count off reads "Partly synced" every hour, which is expected. Its path is still checked owners only
  before anything is read; for every optional sheet except `performance.csv`,
  a loosened path stops the source as it stops the others. A loosened or
  unreadable `performance.csv` path, present or missing, withholds only that
  report's export and write and is reported separately, while the core sheets
  still run and keep their full checks.

**What a simplification would cost.** Counting refusals as failed in
`calls.csv` instead would move Request errors, which counts server failures
only; counting a held call as failed would read every email that waits for a
yes as a failure. Putting the connector point back among `mcp_entry`'s
timing points brings back the sampling that weighted one call as six and
dropped others. Tests: `apps/mcp/test/dataSyncUsage.test.mjs`,
`apps/mcp/test/mcpEntryPoint.test.mjs`, `apps/mcp/test/texMcpDoor.test.mjs`,
`apps/convex/__tests__/usagePeople.test.ts`.

## Tex onboarding in the same source

*2026-12-01, approved by Sayo through Billy.* `onboarding.csv` and `rungs.csv` sit beside the other sheets and
inherit every check above; what they hold and why is [onboarding-funnel](./onboarding-funnel.md).

## The number signed up, public for tex.lc

*2026-12-20, Dev:* tex.lc shows "41/100", the people signed up of the first hundred, and Dev chose a public count from
Context for it. *2026-12-21, Dev:* the number is the people who have texted Tex, staff and test accounts left out ("people
that have texted tex", "no staff no test"). Each usage run writes one Analytics Engine point (`SIGNUP_TOTALS`, dataset
`context_signup_totals`) carrying how many people `activity.csv` (its held rows and the run's new ones) shows texting
on any day, each once, staff left out by the run's staff list; test users' rows are already gone. `activity.csv` keeps
400 days for this, not 90, so nobody drops out of the count. (The first version carried the rows of `sign-ups.csv`, 39,
which held only the accounts the export window reached.) Tex's Worker reads the newest point with its read-only
analytics token and serves the number to tex.lc. Only the count leaves: no person id, day or channel. Every run writes
the point, so the reader always finds a recent one; the number moves once an hour, with the run.

**What a simplification would cost.** A new Convex function for the count breaks the rule that nothing new goes in
Convex outside sign-in; serving the sheet itself would publish rows that must stay owners only. Tests:
`apps/mcp/test/dataSyncUsage.test.mjs` ("each run writes the number of people who texted Tex", "tex.lc's number is the
people who texted Tex").

## Daily Durable Objects operations

*2026-12-30, SUPA-399.* An owner opts in with a private `daily-writes.csv` in the usage folder
(`day:date,writes:number`). The hourly usage export reuses the deployment's read-only analytics connection.
It asks Cloudflare for rows written and read across all namespaces, including previews and staging, grouped
by completed UTC day. The sheet adds reads and the cumulative cycle amounts (cyclewrites, cyclereads, overage). The daily metric is
`max(usage/daily-writes.writes)` on `day`. Each day has one total. Under 1,000,000 is a strict target.
This measures analytics. Check billed usage separately because the invoice can differ.

The last seven complete days are refreshed by date because analytics can change. Older history stays in the
sheet for 400 days. A missing day stays missing or keeps the previously observed value. Never substitute zero.
A failed query or missing latest day makes the run partial. A missing opt-in sheet requests nothing. Both the
member and guest checks still apply, including to a missing path, and the destination is rechecked before
writing. A failure of either optional report leaves the core sheets running. Removing the private sheet stops
the additional request. See `dataSyncDailyWrites.test.mjs` and `dailyWrites.test.ts` for regression checks.

The private operations sheet uses the Supa billing cycle starting on the 20th UTC. Its overage column
estimates operation costs above the included allowances each day from that date under Workers Paid
[pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/). Writes above 50 million
cost $1 per million. Reads above 25 billion cost $0.001 per million. Missing dates or legacy rows without
read totals leave the estimate blank until a complete cycle prefix is available. Use the last completed
day of each cycle, never sum cumulative estimates. Do not use for invoicing or another billing schedule.
