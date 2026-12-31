# A project's checks are made by a seat's subagent (2026-12-27)

Seyi, 2026-12-27: "with this system, most bots should be able to complete their work even if other bots are paused
right? thats the goal", then "maybe each step can be 'subagent approval step' and have it point to seats and not
individual bots ... but if it fails the main agent can fix and rerun". A project used to stop at every step another bot
had to approve, for as long as that bot was busy, paused or out of money.

- **The step names a seat** (`packages/projects/rules/seatSteps.js`). In a project's `lifecycle.csv` a row whose `type` is
  `subagent approval` has a `seat` cell: the folder name of a position in `organization/positions/`. Its owner is the bot
  that has the project. Context no longer writes approvers of its own into a new project's sheet.
- **One action runs it** (`packages/projects/seatCheck.js`, write action `seat_check`). `start` takes one exact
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
  so nobody owes an answer. It is posted before the row is saved, by [one step](#an-answer-is-kept-in-the-mail-and-in-its-row-by-one-step-2026-12-30) that finishes on a second send. A verdict that can't be mailed isn't recorded, and one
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

## An answer is kept in the mail and in its row by one step (2026-12-30)

SUPA-542. A seat's check of a project's step ([seat checks](./seat-checks.md)) ends with a verdict: a line in the
project's mail, and the step's row in `lifecycle.csv` with its line in `activity.csv`. Projects is becoming an app of its
own, and an app call may write 8 times. One verdict needs 4 to 8 writes in a workspace on its object, 14 with every
retry used, and up to 26 where each save also writes `activity.md`. Stopped at 8, the mail would say one thing and
the row another.

- **Projects decides, Context records.** The app says which step, which seat, what the row becomes and what the line
  says. `apps/mcp/src/approvals/recordAnswer.js` writes them. It names no app.
- **It is one step and stays one.** One line in a folder's own mail and one row of a sheet in that folder
  (`changesOneRow` refuses anything else). It is no general way to save outside an app's limits, and no workflow engine.
- **Refused before anything is mailed.** The sheet is read, the row is worked out from it, and the sheet's save is run
  up to its first write (`checkOnly` in `tools/notes/write.js`): who may write there, its version, every app's own rules.
- **Mailed once.** The line carries the check's mark. The same verdict sent again finds it and only finishes what is
  missing. A late line in `activity.csv` carries the check's own id, so two sends leave one, and none is added once
  a newer check has answered or the step has moved on. That repair keeps to an app's ordinary limits.
- **It says what is and isn't saved.** After a failed post it looks at the stored mail before it answers, and where that
  can't be read it says it can't tell.
- **Its own ceiling:** 96 reads and 32 writes, each retry counted, on the call's own store and never one an app is held
  to. 32 is for a workspace whose notes aren't in its object, where each save also writes `activity.md`: an answer with
  every retry used needs 26 there. On its object one writes 6 times, or 8 with the mail to make, and a test holds it to that.
  The app's part only looks: it is given a store that refuses writes. `answer_recorded` logs what a call used, with the
  app and the outcome, never a path or a word.
- **Who answered is Context's to say.** Every read and write is the caller's own, and the audit names the caller and the
  app. The app has no field for either.
- **Not used by the org chart's approvals.** `decisionWriteback` posts no mail, never retries over another version, and
  keeps the sheet's own spelling byte for byte. Putting it through this step would weaken those.

`apps/mcp/test/recordAnswer.test.mjs` fails every write in turn, before and after it lands, once and for good.

## The check is Projects' own action, and stays while Projects is off (2026-12-30)

SUPA-542. Which step a check is of, what it asks and what a verdict makes of the row are in the Projects package. The
gateway hands it one caller's reads and saves (`apps/mcp/src/projects/actions/seatCheck.js`) and Context's step above, once
per call and with the app's name filled in by the gateway.

- **Turning Projects off doesn't stop a check.** An ordinary save can't mark a seat's step done, so a check started before
  the switch would have no way to end. A manifest action may say `whenOff: true`, and only `seat_check` does. The default
  is no, and a test names every action that says yes, so adding one is a decision somebody reads.
- **Off widens nothing.** The same call gets the same answer on and off, a refusal included.
- **Taking Projects out takes the check with it.** Context's own approvals don't use it and carry on.
- **It is held to an app call's limits** like Projects' other actions. Starting a check writes at most 6 times,
  or 8 with saves lost to somebody else's, where the ninth it could want is a line of the derived `activity.md`. Only the
  recording has a ceiling of its own.

`projectsApp.test.mjs` and `seatCheck.test.mjs` in `apps/mcp/test/`, and `packages/projects/tests/seatCheck.test.mjs`, fail if any of it is reversed.
