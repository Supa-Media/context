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

## Bots on the rented server (2026-12-27)

The first version covered Cloudflare's runs only, and most bots moved to the server a day later, so their tokens were
read for the daily limit and thrown away. Seyi: "WHY ISNT IT LOGGED ON THE RENTED SERVER??"

A model's answer that passes through `/machines/out` now logs a `login_out` line in `context-mcp` with `outcome:
"counted"`: the bot, `kind` (a sign-in: `claude` is Claude Code, `codex` is Codex; an API key: `claude_key`, `openai_key`), the run, the model, and the same `fresh`,
`cacheWrite`, `cacheRead` and `output` as `run_end` (`apps/mcp/src/http/planUsage.js` `tokenSplit`). One line an answer,
so any hour can be added up. The model's name is held to our list here too.

- **OpenAI's input count includes what it read from cache.** The log takes it out. The daily limit's dollars still price
  all of it as new input: correcting that moves when a bot stops, which is the owner's to decide.
- **Not counted:** an answer that was refused, one cut before it named its model and its usage, or a whole answer too long
  to read (1 MB): these have only their usual `login_out` line. One that named its model with no usage we can read, such as
  OpenAI's older Chat Completions, is logged as `outcome: "uncounted"` with no numbers. A Claude answer cut midway has what
  was said by then.
- **Not the same as Cloudflare's yet:** OpenAI's cache writes, where it reports them, are in `fresh`. The line has no
  account, so two sign-ins of one kind can't be told apart, and these counts are not in `bot_run status`'s kept days.

Tests: `apps/mcp/test/loginOut.test.mjs`, `apps/mcp/test/loginCodex.test.mjs` and `apps/mcp/test/botSpend.test.mjs`.

## Tests of Cloudflare's runs

`infra/bot-runner/test/usage.test.mjs`, `apps/mcp/test/botEnvironment.test.mjs`,
`apps/mcp/test/botEnvironmentMultiAccount.test.mjs` and `apps/mcp/test/botRunMcp.test.mjs`.
