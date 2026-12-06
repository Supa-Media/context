# A bot's card says how it runs, and three missed checks is offline (2026-12-05)

Agent mail v2, change 7, approved by Seyi on 2026-12-05 (7:10 PM ET). Every bot card states how the bot runs, how it
wakes, how often it checks, whose it is and its backup; every check is a heartbeat; a bot that misses three of its
own checks is offline; a paused bot is paused, never offline.

The card's front matter, read by `packages/shared/src/botPresence.cjs` for the gateway's roster
(`orient { about: "roster" }`, "Other bots here") and the app's bot page alike:

- `runtime:` `loop` (wakes itself on a schedule and checks its mail; cloud agents are loop, since they can't take a
  webhook), `webhook` (Context calls it) or `runner` (the local Context runner). With none, a bot reached by webhook
  is `webhook` and any other is `loop`.
- `checks_every:` minutes between its checks (`15`, `15 min`, `1 h`); 5 with none or with words that aren't a time.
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
