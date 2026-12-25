# Each run has its own grant (SUPA-367, 2026-12-24)

A bot had one grant row, and minting replaced its token. A transcript, an alert or a refused refresh minted one too, so
any of them could cut a running run off from Context, and two runs of one bot could not be going at once.

- **One run, one row, as a Tex job's is (SB-105).** Only a row whose token has expired is used again, so a bot has no
  more rows than it had grants live at once.
- **A run ends by its tokens' hashes, never by a row's id.** A row is used again, so a late end naming the row could end
  the run that has it now. `/runner/start` answers `grant`, the SHA-256 of the token it minted. The runner keeps it with
  the run, adds each refresh's, and names them all to `/runner/end`. A hash opens nothing, so the runner's object still
  holds no credential.
- **A refresh leaves the earlier token live** until its own hour or the run's end, so a refused refresh costs nothing.
- **An end that names no grant ends all of the bot's.** That is what a gateway or runner from before this sends. A
  malformed list is refused, never read as "all".
- **Behind `bots.grant-per-run`,** judged in the control plane for the bot's person, on for everyone since 2026-12-25. Off, a bot has
  one row, its next grant replaces the last, and any end ends it, whatever it names.

- **A grant lives an hour.** One asked for with `long` lives two, for a run on a computer its person keeps for their own
  bots, where nothing renews it ([computers](./computers.md#a-server-only-for-your-bots)). The control plane gives it only
  with that person's switches on, and never to a helper.

Tests: `apps/convex/__tests__/botRunGrants.test.ts`, `apps/mcp/test/botRunnerGrants.test.mjs` and
`infra/bot-runner/test/runnerGrants.test.mjs`.
