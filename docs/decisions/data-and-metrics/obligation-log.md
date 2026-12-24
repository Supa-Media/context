# The obligation log: every obligation's lifecycle, per bot (2026-12-18)

Seyi asked for it on 2026-12-18: "we need to keep a log of obligations being fulfilled, that's pretty crucial, we need
to tell who's more overloaded than who, and which bots might need to have their environment fixed, and which bots
need their work split up." Brief: SUPA-255, approved by two engineering-org seats.

- **Append-only, in the workspace's own object.** `ws_obligation_events` keeps one row per event (`opened`,
  `fulfilled`, `cleared`, `reassigned`, `stale`) and never changes one; `ws_obligation_days` keeps per-bot daily
  counts after the events go (400 days, as the mail log). No new Durable Object.
- **One id per ask.** The id is `obligations.js`'s `obligationId` (source, note, thread, who owes it), and a queue row
  uses the same parts, so an ask held in both `ws_bot_asks` and `ws_obligations` is opened and closed once.
  `ws_obligation_open` holds the open set: a close of one not open writes nothing, so a prune never marks an already
  fulfilled ask stale.
- **Fulfilled is the debtor's answer.** A reply (or a review's decision) by the one who owes or handles it fulfils it;
  a close, a resolve, a withdrawal, a note gone or a parked project clears it. A lifecycle holder whose part ended (the
  step moved on, or they approved) fulfils it; a step whose holder changed is reassigned. A project's `assignee:`
  passed on fulfils the old holder's and opens the new one's.
- **Flags are hints.** `stalled`, `silent`, `overloaded`, `split`; nothing is reassigned automatically, and there is
  no combined score (Seyi, 2026-12-01). `overloaded` by time also needs a median over an hour: on the PR #1021
  preview a holder handed on after 4 seconds read as overloaded beside one handed on after 1.
- **Privacy.** Ids, names, paths, kinds and times only, never a message's words; a read counts only notes the reader
  may open.
- **No rollback flag.** `CONTEXT_OBLIGATION_LOG` was removed (SUPA-255, 2026-12); the log is always on. To stop it, revert the change.

Reads: the object op `ws.obligations.log`, `orient { about: "obligations" }`, one line in a bot's check-in, and the
Obligations box in a bot's panel. What a "simplification" would cost: pairing by note again (as the mail log does)
double counts asks held in two tables and loses reopened ones. Tests: `apps/mcp/test/obligationLog.test.mjs`,
`apps/mobile/__tests__/botObligations.test.ts`.
