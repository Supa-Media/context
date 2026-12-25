# Each run's tokens are logged by sign-in and kept two weeks (SUPA-458, 2026-12-25)

Asked for by Seyi: "a breakdown by account and also tracking cached tokens". A bot's day of spend was one number that
went at midnight, so nobody could say which shared sign-in was being used up, or whether the cache was working.

`run_end` now says the bot, the sign-in, how long the run took, what woke it, and its fresh input, cache-write,
cache-read and output tokens, with the share of input read from cache, in total and by model
(`infra/bot-runner/src/usage.js`). The bot's object keeps the same numbers added up by day, sign-in and model for 14
days, one row written with the ledger's own at the end of a run, and `bot_run` `status` answers them as `usageDays`.
Days are ET days, as the daily limit's are.
A day more than 14 days old is dropped, and a read of the kept days that fails or hangs is skipped: the run ends and
the kept days are left as they were.

- **A model name is not trusted.** The box writes it and the bot can write there, so only a model on our list, or the
  run's own, is kept by name; anything else is counted as `other`.

- **The label is a person's word, in the environment's note.** `accounts: [claude-code/account-1=team]` names a slot; a
  slot with none is logged by its name. It is a short word, so an email doesn't fit, and a wrong line is left out: a
  label never stops a run. It describes a slot, so replacing a slot's sign-in means changing its line. The app's own
  environment editor doesn't know the line yet and drops it on save; the log then falls back to the slot's name.
- **It never decides anything.** Resting, failing over and the daily limit go by the slot (`signInSteps.js`), as before.
- **What it can't count:** a run whose container is gone before its result is read has no tokens to log, and is not
  charged either. The dollars are the ledger's estimate, which prices every cache write at 1.25 times input.

Tests: `infra/bot-runner/test/usage.test.mjs`, `apps/mcp/test/botEnvironment.test.mjs`,
`apps/mcp/test/botEnvironmentMultiAccount.test.mjs` and `apps/mcp/test/botRunMcp.test.mjs`.
