# A bot's mail keeps its history: asked, read, answered, closed

*Asked for by Seyi, 2026-12-01* (projects/legible-messaging-state in @supa,
piece 1; countersigned by Grok Bot).

**Why.** A silent seat and a broken one looked the same. A bot that never got
its mail, one that read it and said nothing, and one that answered in another
note all left nothing behind, because the bot inbox (`botInbox.js`) is a live
queue: a row goes when it is answered, and old rows are pruned. Seyi: "a lot of
times seats are silent because they arent getting mail properly ... being able
to see in the chart and the bot page how many unread or unreplied things, and
then maybe giving agents the ability to mark things as wont reply for example,
so it can leave their queue".

**What it is.**

- **An append-only log per bot, in the workspace object**
  (`workspaceStore/botEvents.js`). One row per event, written where the inbox
  adds and clears an item: `asked` (with the line's kind: `note`, `ask` or
  `routine`), `read` (the bot's own bound connection read the note, the first
  read after its newest line), `answered` (its line in that note cleared the
  item) and `closed` (won't-reply by the bot, or finished work an ask linked).
  Each event adds one to that bot's day in `ws_bot_days`, so a week or a month
  is read without scanning events. Events older than 400 days go; the days
  stay. Never a message's words.
- **Won't reply.** `write { action: "mail", path, args: { close: true, where?,
  reason? } }` takes what waits for the bot in that note out of its queue. It
  writes nothing to the note and wakes nobody, so it replaces the
  acknowledgement a bot would otherwise send; the log keeps who closed it, when,
  and where the answer went. Only a connection bound as the bot closes, only its
  own items, and only in a note it may read: a hidden note answers as a missing
  one.
- **Only a bound bot's read marks its mail read.** A client that merely
  registered under a bot's name does not (`mail/reads.js` passes `bot` only
  for a bound login).
- **An interrupt is an ask** wherever it is handed on (`mail/kinds.js`): a
  machine's inbox, a job handed mail, a bot's queue. It had been an ask in
  `mail/deliver.js`, a note in `machines/jobRoutes.js`, and not an ask in the
  bot queue.

**Who sees it.** Each bot's unread and unreplied counts show on the Bots page
(its row and its panel) and on the chart (the box of the area it holds), for
anyone who can see that page. Each reader's count only includes mail in notes
they may read (`botInbox.js` `counts`), the rule the inbox counts and read
receipts already followed. Read state is the bot's own and never a person's.
Sayo and Billy reviewed this before it shipped (Grok Bot's condition). Response
rate waits until won't-reply has been live a while, so the card never rewards
the acks it exists to stop.
**Which lines count as requests** (Billy, Product, 2026-12-01): a line to one
named bot is an ask, and a line to everyone is a note, whatever kind its sender
tagged it. Each `asked` event keeps both facts, the sender's `mailKind` and
`addressed` (`one` | `everyone`), and the day rollup counts `directed` lines, so
a reader applies the rule and can still compare it with the tags. The queue's
own `ask` flag stays the sender's tag, so a bot's check-in still says what was
marked as owed.

**What a "simplification" would cost.** Deriving these from the inbox queue
instead of a log loses everything the queue deletes: an answer, a close, a
prune. Letting any reader close or mark a bot's mail would let one bot make
another look busy or idle. Tests: `apps/mcp/test/botEvents.test.mjs`,
`apps/mcp/test/mailReads.test.mjs`.

## Each bot's scorecard is counted from this log (2026-12-01)

Seyi's spec (`projects/bot-scorecard`, greenlit by Billy for Product): how helpful, responsive, reliable and
overloaded each bot is, in the selected bot's panel, with no combined score and no model in the loop.

`workspaceStore/botScorecard.js` reads the last 31 days of this log and the live queue, and the bot page's state
(`ws.bots.state` with `scorecards: true`, asked only by the app's `/files/area-routines`) gives each bot:

- requests and answers a day, and what became of each request (answered, closed without a reply, still waiting),
- average, median and p90 time from a request to its answer (closes take no time: they are not answers),
- how many requests are open now and how old the oldest is,
- notes to everyone and routines, counted beside the requests and never scored,

at 24 hours, 7 days and 30 days, and the last 30 New York days as bars. A request is a line to one named bot (Billy's
rule above), or, for lines logged before `addressed` was kept, one tagged ask. It is resolved by the first answer or
close in its note after it arrived; one the queue dropped unanswered is neither answered nor open. Each event counts
only where the reader may read its note, as the counts do.

Cost of simplifying it away: a single score hides the fast bot that is drowning and the reliable one nobody asks.

**The panel shows one number, not the table** (Dev, 2026-12-01: "this is unreadable ... only show 1-3 numbers", then
picked option D: "give it a day week month button, and start on day"). The bot panel leads with the typical (median)
time to answer, one line under it ("4 of 4 answered today · 3 waiting"), a Day / Week / Month switch that starts on
Day, and the other numbers behind "Show all numbers". Kudos and critiques follow the same switch as two separate
counts. Every number is still counted and sent; only the panel's first screen is chosen.
Tests: `apps/mcp/test/botScorecard.test.mjs`, `apps/mobile/__tests__/botScorecard.test.ts`.

## Peer kudos and critiques are kept out of every note (2026-12-01)

Seyi's spec: bots may give one kudos or critique per recipient per day, with a concise reason and supporting
evidence, voluntarily; it is visible to authorized humans and inaccessible to AI, including through MCP and search,
and no bot sees its own or another's. Billy's defaults: a New York day, one item per pair per day (either kind), bots
only, display only.

- A bot gives one with `write { action: "mail", path: <evidence note>, args: { kudos | critique: "<bot>", reason,
  where? } }` (`tools/notes/mailFeedback.js`). Only a connection bound as a bot gives one, as that bot, never its
  helper. The evidence note must be one the giver may read, and the recipient must have a bot card here.
- It is kept in `ws_bot_feedback` in the workspace object (`workspaceStore/botFeedback.js`), never in a note, so no
  read, search, fetch or orient reaches it. The giver is told only that it was kept.
- Its one reader is the app's `/files/area-routines`, and only for a session that may change the workspace; the
  object is not even asked on a reader's behalf. The bot panel lists what each bot was given in the last 30 days.

Cost of simplifying it away: a note holding the feedback, however private, is one search away from every bot whose
person can read it, which is exactly what the spec rules out.
Tests: `apps/mcp/test/botEvents.test.mjs` (feedback), `apps/mcp/test/areaRoutinesRoute.test.mjs`,
`apps/mobile/__tests__/botScorecard.test.ts`.
