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
- **A refusal's own words are logged**, so the next one says why.

`apps/mcp/test/botRunnerNotices.test.mjs` runs the real mail step from notes nobody has joined, and fails if a notice
goes back to naming its person, to a plain note for a manager, or to leaving out `used`.
