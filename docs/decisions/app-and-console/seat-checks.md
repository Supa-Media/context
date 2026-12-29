# A project's checks are made by a seat's subagent (2026-12-27)

Seyi, 2026-12-27: "with this system, most bots should be able to complete their work even if other bots are paused
right? thats the goal", then "maybe each step can be 'subagent approval step' and have it point to seats and not
individual bots ... but if it fails the main agent can fix and rerun". A project used to stop at every step another bot
had to approve, for as long as that bot was busy, paused or out of money.

- **The step names a seat** (`apps/mcp/src/projects/seatSteps.js`). In a project's `lifecycle.csv` a row whose `type` is
  `subagent approval` has a `seat` cell: the folder name of a position in `organization/positions/`. Its owner is the bot
  that has the project. Context no longer writes approvers of its own into a new project's sheet.
- **One action runs it** (`apps/mcp/src/tools/notes/seatCheck.js`, write action `seat_check`). `start` takes one exact
  version (a pull request with its commit, or a note) and answers a short brief with a one-time ticket for a new subagent.
  `open` tells that subagent what to check, `done when` and `check` in the template's row. `verdict` records pass or fail with the reasons. A fail sets the row to
  `failed`; the bot fixes it and starts again. After 3 fails the seat of the project's lead decides what happens.
- **Context writes the question, not the bot being checked.** `open` answers from the seat's folder and the template's
  row. The project's own words are shown beside the template's, never in their place; where no template here has the
  step, it says so and shows the project's.
- **A verdict is of what was asked.** The ticket is kept hashed with the seat and version (for a note, its etag too), so a link,
  seat, state or note changed while the check runs ends it, and it has to be started again.
- **Every verdict is mail** (Seyi: "I still want it to show up as mail from the role to the person running the
  subagent"). It goes in the project's `mail.md`, from `<seat>-subagent` to whoever started the check, as a closed thread,
  so nobody owes an answer. It is posted before the row is saved. A verdict that can't be mailed isn't recorded, and one
  sent again is mailed once. The mail is never seen by more people than the project's sheet and front note are: for a
  private project it is made private, and where it can't be, the check isn't started.
- **An ordinary save can't mark such a row `done`,** or change the version a passed one names or give one another type (`seatStepProblem`,
  asked in `tools/notes/write.js`). `skipped` with the reason is always open: that is how a person's yes, or a step that doesn't
  apply, is recorded. The app's own editor, which is people, is not held to this.
- **Separate computer runs.** The gateway looks up the live run from the caller's grant. A check started
  there requires a new, non-resumed helper of the same owner and bot, started after ticket issuance. The first open
  binds the sheet digest to that helper using the sheet revision. Only that run can finish. If it exits,
  start a replacement check. The verdict records pseudonyms for the starter and reviewer. The starter
  can be a coordinator, so these identifiers alone cannot establish who authored the work.
- **Limits.** Older tickets and clients without computer run identity still rely on the independent
  reviewer instruction. This workflow check is separate from permissions.
  Permissions never depend on this verdict. Access changes follow the [sensitive self-review process](../repository-and-review.md#builders-review-their-own-code).
- **Rejected:** a table of checks (the sheet already holds everything a person looks at); letting the bot write the
  subagent's instructions (it would word its own exam); waiting for the seat's real holder (the reason for all this).

`seatCheck.test.mjs`, `projectHandoff.test.mjs` and `projectTriage.test.mjs` in `apps/mcp/test/`, and `runner.test.mjs` in
`infra/bot-runner/test/`, fail if any of it is reversed.
