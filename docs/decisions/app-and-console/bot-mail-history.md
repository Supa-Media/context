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

**Who sees it.** Nothing in this step is shown anywhere new. Unread and
unreplied counts on the Bots page and the chart wait for Sayo and Billy to
approve who may see read state (Grok Bot's condition), and response rate waits
until won't-reply is live, so the card never rewards the acks it exists to stop.
The rule for which lines count as requests waits for a week of ask-vs-note
measurement.

**What a "simplification" would cost.** Deriving these from the inbox queue
instead of a log loses everything the queue deletes: an answer, a close, a
prune. Letting any reader close or mark a bot's mail would let one bot make
another look busy or idle. Tests: `apps/mcp/test/botEvents.test.mjs`,
`apps/mcp/test/mailReads.test.mjs`.
