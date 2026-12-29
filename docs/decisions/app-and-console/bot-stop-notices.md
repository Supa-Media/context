# A notice that a bot stopped is sent by the mail's own rules (2026-12-23)

SUPA-313. A managed bot mails its person when it pauses at its daily limit and when its health turns bad
([bot-runner](./bot-runner.md)). All 14 of one day's notices were refused by the mail step, while the tests, which
stubbed that step, passed.

- **Both kinds are sent from one place**, `apps/mcp/src/botRunner/notices.js`, so a new mail rule is met once.
- **Every line says `used`.** A bot's line in a mail folder is refused without it.
- **A person is told in their own mail with the bot, and never by name.** A name that has not joined the note is
  refused, and a person seldom has.
- **A manager that is a bot is asked, at its position.** A plain note wakes no bot, and a new line to a seated bot by
  name is refused (SUPA-275). With no position it is asked in the note between the two bots.
- **A manager is found by its card, then asked by its mail name.** A card says `reports_to: Mr Beast` while seats and mail
  know that bot as `growth-lead`: such a notice was refused, or, for a name with a space, never tried and never logged
  (2026-12-29).
- **A refusal's own words are logged**, so the next one says why.
- **A notice says it is automatic, what happened, and what is needed of the person, or that nothing is.** The first one
  delivered was answered "what do you need from me", by a person writing to a bot that did not know it was sent
  (2026-12-24).
- **"Stuck" counts only time the bot was free, and at least 30 minutes of it.** That first notice was also wrong: the
  mail had come during a 57-minute run, and the next run started 7 seconds after the notice. The runner keeps
  `freedAt`, set when a run or a pause ends.
- **A refused notice is tried again**, 3 times a day at most: an alert at a health check 10 minutes or more later, a
  pause at its hourly recheck. Before, a refusal counted as sent and the person heard nothing that day.

`apps/mcp/test/botRunnerNotices.test.mjs` runs the real mail step from notes nobody has joined, and fails if a notice
goes back to naming its person, to a plain note for a manager, or to leaving out `used`.
`infra/bot-runner/test/health.test.mjs` and `runnerNotices.test.mjs` hold the wait and the retries.

## A busy Context is never a refusal

2026-12-25: a 503 `connection_not_kept` on the run's grant mailed a bot's
person to check their access and its card. The gateway reads "no grant" only from an answer that refuses one. A grant
answered 5xx, or a call that never got through, is tried twice more (0.5 s, then 1.5 s), and a timeout not at all;
still unanswered, or a session or bot sign-in the workspace could not be reached for, is "workspace busy": the runner
keeps the queue and tries again with backoff.
