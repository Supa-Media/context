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
- **A run with no result, or part of one** (stopped, out of time, or its container gone) is logged, and charged to the
  daily limit, at the tokens its answers were counted at as they passed ([project-cost](../observability/project-cost.md),
  2026-12-27). Such a run used to be charged nothing, so a bot could go past its limit. A Codex or Antigravity run still
  is: its answers aren't read. The dollars are the ledger's estimate, which prices every cache write at 1.25 times input.

## Codex counted once (2026-12-27)

On Dec 26, 47 Codex runs logged 10 billion tokens. Codex differs from Claude Code in two ways, both seen on the real
program (0.177.4) against a stand-in model: a resumed session's `turn.completed` has the total of every turn so far, and
its input count includes the cached part, under names of its own. The coordinator's own turns were read right. A helper's
were not: each time a thread was given more, or reopened, everything before was added again, and its cached input was
logged and priced as new input. So was the cached input of a run that is one Codex turn.

`infra/bot-runner/src/codexUsage.mjs` is the bot runner's one reader of Codex's counts: it takes the cached part out of the input and
the session's earlier total off a later one. A session whose earlier total can't be read counts whole.

- **A Codex bot's dollars on Cloudflare fall with it**, so its daily limit is reached later, at what it really used.
- **Not counted:** a helper's Codex turn, or a run that is one Codex turn, says no usage when it is stopped or fails. If
  that helper's thread is resumed, those tokens are taken off with the rest of the earlier total.
- **The server's own reader** (`apps/machine-runner/src/codex.rs`, `drive.rs`) still adds the session's whole cached and
  cache-write totals at every turn, and leaves the cached part in the input. The log below doesn't go through it.
- **Sent into the box by its source text**, `codexTokens` met a helper the bundle adds (`__name`) and the box lacks, which
  would have emptied every such run's result. `resultCommand` now has a stand-in. A failed or cut Codex turn's result was
  already emptied that way: it now has its reason and its tokens, so it is charged, and a run stopped by a usage limit
  moves to another sign-in at once.
- **Codex counts logged before this are wrong** and are not corrected: don't compare across the change.

Tests: `infra/bot-runner/test/codexUsage.test.mjs`.

## Bots on the rented server (2026-12-27)

The first version covered Cloudflare's runs only, and most bots moved to the server a day later, so their tokens were
read for the daily limit and thrown away. Seyi: "WHY ISNT IT LOGGED ON THE RENTED SERVER??"

A model's answer that passes through `/machines/out` now logs a `login_out` line in `context-mcp` with `outcome:
"counted"`: the bot, `kind` (a sign-in: `claude` is Claude Code, `codex` is Codex; an API key: `claude_key`, `openai_key`), the run, the model, and the same `fresh`,
`cacheWrite`, `cacheRead` and `output` as `run_end` (`packages/shared/src/answerUsage.cjs` `tokenSplit`). One line an answer,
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
