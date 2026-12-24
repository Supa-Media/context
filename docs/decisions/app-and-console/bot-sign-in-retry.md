# A run whose sign-in could not be renewed tries again soon (2026-12-24)

A run's Context and GitHub sign-ins last an hour, and the runner renews both at 50 minutes. One renewal was refused in
the seconds Context was too busy to answer, and the bot sat locked out of its mail for 45 minutes: the refusal had already
ended the old sign-in, and the next try was a whole 50 minutes later.

- **It tries again after 1, 2, 4, 8 and 15 minutes**, then only at the usual 50, so a sign-in that is really broken never
  loops. A refusal somebody decided (its limit, a pause) is not tried again early.
- **Its person is told once a day** when those five tries fail, in a sentence the gateway owns (`cut off` in
  `apps/mcp/src/botRunner/alert.js`). It does not mark the bot unhealthy: that stops it being woken, and its next run
  signs in afresh.
- **It asks for nothing new**: the same question the 50-minute renewal asks, answered by the same checks.

Waiting the whole 50 minutes again is simpler, and costs every bot that asked it something most of an hour. In
`infra/bot-runner/src/refresh.js`, held by its `refresh.test.mjs` and `refreshRetry.test.mjs`.
