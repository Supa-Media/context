# A bot's card says how it runs, and three missed checks is offline (2026-12-05)

Agent mail v2, change 7, approved by Seyi on 2026-12-05 (7:10 PM ET). Every bot card states how the bot runs, how it
wakes, how often it checks, whose it is and its backup; every check is a heartbeat; a bot that misses three of its
own checks is offline; a paused bot is paused, never offline.

The card's front matter, read by `packages/shared/src/botPresence.cjs` for the gateway's roster
(`orient { about: "roster" }`, "Other bots here") and the app's bot page alike:

- `runtime:` `loop` (wakes itself on a schedule and checks its mail; cloud agents are loop, since they can't take a
  webhook), `webhook` (Context calls it) or `runner` (the local Context runner). With none, a bot reached by webhook
  is `webhook` and any other is `loop`.
- `checks_every:` minutes between its checks (`15`, `15 min`, `1 h`); 15 with none or with words that aren't a time
  (5 until 2026-12-08; see below).
- `belongs_to:` its owner, as before.
- `backup:` a bot of the **same owner** only. A backup naming another person's bot, itself, or no bot is shown as
  ignored and never used: nothing crosses principals (the doc's privacy rule).
- `paused: true` (or `status: paused`): paused, whatever its checks say, and never a bad state.

Presence: the last `orient { check: true }` (`ws_bot_checks`) is the heartbeat. Online until three of its cadences
pass without one, then offline; never checked is "Not checking yet". The app says Online, Offline and Paused where it
said Checking and Stopped checking (stopped was two missed checks of 5 minutes); its health line keeps the last
check's time, and Setup says the cadence once.

What a simplification would cost: a fixed 10-minute window marks every 15-minute loop bot offline between checks; a
backup taken by name alone would let one principal's asks fall to another's bot. Tests:
`apps/mcp/test/botPresence.test.mjs`, `apps/mcp/test/orientArea.test.mjs` ("states each bot's card and presence"),
`apps/mobile/__tests__/botHealth.test.ts` and `apps/mobile/__tests__/areasBotsView.test.ts` ("a bot's card states").

## The bots' check-in SLO is 15 minutes (Dev2, 2026-12-08)

A bot whose card said nothing was held to a 5-minute check-in, so a bot that checked every 15 minutes, to spare its
usage, read offline after 15 minutes without a check. Dev2 set the check-in SLO for every bot to 15 minutes: the
default `checks_every:` is 15 (`DEFAULT_CHECK_MINUTES`), so a card with none reads offline after 45 minutes without a
check, and every setup prompt, check-in guide and "Nothing new" answer asks for a 15-minute check-in. A card may still
say a shorter or longer cadence and is held to its own. A task note's mail rhythm (`CHECK_RHYTHM`, note-mail) and a
helper's wait for an answer are separate and unchanged. What reverting it would cost: every bot on a 15-minute loop
reads offline again, or runs 5-minute checks it can't afford. Tests: `apps/mcp/test/botPresence.test.mjs` ("three
missed checks is offline"), `apps/mobile/__tests__/botHealth.test.ts`.

## Every check-in lists the bot's unfinished projects (Seyi, 2026-12-09)

Seyi, 2026-12-09 8:21 AM ET (t_pqsp): "I feel like I already asked for this but literally its not getting done". A
bot only saw its projects when someone mailed it about them, so owned work could sit untouched.

- **`orient { for, check: true }` ends with the bot's unfinished projects**, in every answer: one with nothing new,
  one with mail, and the full answer a first check-in gets. Each line is the project note's path, its status, its
  priority, whether the bot owns it, builds it or both, and its next due time in Eastern Time, marked OVERDUE once
  past.
- **Which projects**: `<projects>/<name>/about.md` whose `owner:` or `builder:` names the bot, by name or mail name,
  in a list or in brackets ("co-owner Bug Basher"), and whose status is not a Done word (`lists/statuses.js`), so a
  paused or backlog project still shows.
- **Next due**: the soonest of its `due:` line, its next dated timeline step after its last update
  (`projectTimeline.js`, as the stall alert reads it) and its soonest due open lifecycle step (`lifecycle.csv`).
- **Privacy**: only notes the reader may open; paths, statuses, priorities, a step's name and times, never a body.

What a "simplification" would cost: owned work goes quiet again whenever the mail does. `test/projectStalls.test.mjs`
("a bot's check-in lists every unfinished project it owns or builds", "an owned project's next due is its soonest open lifecycle step") and `test/botInbox.test.mjs` ("every check-in
lists the unfinished projects") fail if it is reversed.
