# A bot has as many backups as there are accounts (SUPA-300, Seyi, 2026-12-23 11:50 PM ET)

Seyi: "we should be able to set different levels of backups, not just 1 backup. as many backups as we have accounts".
Until then a bot with a sign-in of its own never used its environment's accounts, so every shared one sat unused, and a
backup that hit its own limit was started again and again.

Seyi, 11:59 PM ET the same night: "lets just remove the logins from the runner, have it use the environment". This
replaces the own-first rule in [bot-runner](./bot-runner.md) for a card with a `fallbacks:` list, and for every card
once the own logins are gone.

- **The chain** (`apps/mcp/src/botRunner/signInSteps.js`). A run tries each account its environment holds for the card's
  harness, then the bot's own sign-in while one is still saved, then the same two for each harness in the card's
  `fallbacks:`, in the card's order. Bots start on different accounts of a pool, so they don't all drain the
  first. Each is a step, `<harness>/own` or `<harness>/<slot>`: the runner's list and the logs hold those names only.
- **The card opts in**, so bots move one at a time and a move is undone by one line: a bot with its own sign-in uses the
  shared accounts only when its card has a `fallbacks:` list, because that changes whose plan the work is billed to.
  Naming its own harness is enough (`fallbacks: [claude]` on a Claude bot). Without the list nothing changes.
- **Isolation is unchanged.** Only accounts the bot's own person saved, in this workspace, for the card's environment.
- **Each step rests by itself** (`infra/bot-runner/src/fallback.js`), for three hours after a limit or a failed run, a
  backup's too; the first is used again when its rest ends. A limit moves on at once; another failure waits its usual
  retry. When every step rests the chain is tried from the top, so rests never leave a bot without a run.
- **A failed ChatGPT run says why.** `run_end` logs `codexFailure`, one of a fixed list, and for a last turn that ran out of
  time (`cut`) also what Codex last ran into (`codexCause`). A coordinator's run ends with a row of its own, which hid its
  last turn's failure until 2026-12-26 (`terminalFailure` in `infra/bot-runner/src/scripts.js`).
- **A refresh is pinned.** The 50-minute credential refresh names the step its run started on. It used to be able to get
  the other harness's, and the run then lost its Context access.
- **Google can be a backup** (`google`), and `fallback_model:` may be a list, one model for each backup.
- **Removing a bot's own Claude sign-in** (`bot_run disconnect`, `harness: "claude-code"`, with the revision from
  `status` for that harness; `apps/mcp/src/botRunner/ownSignIn.js`) erases the token, so it is refused unless the bot's
  environment holds a Claude sign-in of the same person that is not resting. An API key is never removed this way. A run
  that started on the bot's own sign-in loses it at its next 50-minute refresh, so wait for that run to end first.
- **The own sign-in stays in the code** while any bot depends on one: bots of other people still do.

Reversing it: remove the card's `fallbacks:` line, or `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off` for every shared account.
`apps/mcp/test/botSignInSteps.test.mjs` and `infra/bot-runner/test/fallback.test.mjs` fail if the code goes.

## A bot on shared logins can change its main provider (SUPA-361, 2026-12-30)

A bot that runs only on its environment's shared logins can test and change its main provider (Claude Code, Codex or Google) in Bot, Setup, Harness, and through `bot_run`, behind the rollback flag `bots.shared-harness` (on for staff from 2027-01-02, off for everyone else until one bot has been moved there and back on real logins). The fault: the Harness setup tested only the bot's own sign-in, and switching never updated `fallbacks:`, so a shared-login bot was refused and an old main dropped from its backups.

- **One chain.** `apps/mcp/src/botRunner/switch.js`, `antigravity.js` and `botRunner/sharedHarness.js` ask the run's own `chooseSignIn` for the chosen provider; no second copy of the rule, and `gate.js` is unchanged. Bots with their own sign-in for that provider, or an API key, keep today's login path.
- **Test result on the login used.** One sealed, tokenless vault slot per bot holds the test's card revision, environment, harness, account slot, connectedAt and version for five minutes; never a token. Reconnecting or disconnecting the login, editing the card, a later limit or another tab's test each answer their own words. A save after a later limit still goes through (the pinned step is not chosen again).
- **The card save.** On a card whose `fallbacks:` line names a provider, or a bot on shared logins only, the old main becomes the first backup and the rest keep their order; a shared-only card without the line gets one. A shared Google switch saves no account id. Claude's model is the last one it used, else the one it would use as a backup. One card save, then the runner handoff. An empty line or `none` on a bot with a sign-in of its own stays as it is: naming a provider there would put it on the shared plans.
- **Back to its own Claude.** A bot that left its own Claude sign-in for a shared login has no sign-in to keep the next test beside, so that test waits in the same sealed slot, marked `own`, holding a fingerprint and never the token.
- **Status and Run order.** `status` answers each provider's shared-login counts (healthy, next free time), whether own sign-ins exist, the environment and whether the main provider can be changed; `order`'s "Change the main one in Harness" hint follows it. With the flag off, answers and Setup are today's.
- **Proof.** `apps/mcp/test/botHarnessSharedLogins.test.mjs` covers the six switches, the card and fallback order, refused saves, limits, own-sign-in paths, isolation and flag-off answers; `apps/mobile/__tests__/botRunner.test.ts` holds the Setup states. Reversing it: turn the flag off (rollback) or revert the PR; cards already switched keep running on their ordinary card lines.
