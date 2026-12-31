# The planning step closes itself

## The planning step closes itself once the project note has the facts (2026-12-24)

A project's `lifecycle.csv` has a planning row (id `fields`) that is done when
priority, estimate and builder are in `about.md`. Asks are made from the sheet
alone, so until somebody ticked the row by hand its owner went on being asked
for facts already written down. Context now ticks it (SUPA-357, approved by two
engineering reviewers, 2026-12-24). The rules
are the Projects app's: `packages/projects/planningClose.js`, `rules/planning.js`
and, for which saves count and the wait for typing to pause, `planningSaves.js`.
The gateway hands it the saver's own session
(`apps/mcp/src/projects/planningClose.js`); tests:
`apps/mcp/test/planningClose.test.mjs` and
`packages/projects/tests/planningClose.test.mjs`.

**Close the row, not skip the ask.** The app and the approval code read only the
sheet. Skipping the ask would leave both showing planning as open; closing the
row keeps one record, and `by` says Context did it.

**Every rule must hold,** or the row stays open and asks as before:

1. It is the row `fields`, and its `done when` names priority, estimate and
   builder.
2. It is the current step, and its state cell says exactly `waiting` or
   `active`. The shared reader takes any word it does not know for `waiting`, so
   the cell itself is read.
3. It has no approvers and is not waiting on someone.
4. `about.md` has a priority from P0 to P4, an estimate and a builder. Blank, or
   starting with a placeholder (unassigned, none, nobody, TBD, TBC, "to be",
   pending, n/a, "-", "?"), counts as missing, whatever follows. Placeholders are
   whole words: a builder named Nonesuch is a builder.
5. The code row, and each UX and QA row whose `done when` starts with
   "builder's", already name that builder, in `owner` and in `builder` where it is
   filled. A sheet made before the builder was named has the project's owner on
   those rows, and closing planning would send the next ask to them.

**What it writes.** The planning row's `state`, `by`, `at` and `link` (after what
the link already held). No other row, and never `approved`.

**When.** Behind the answer of a `write` that saved `about.md` or the sheet, and
three seconds after the app saves `about.md` if none of the three facts was typed
over since. A comment, or the id, owner and dates Context adds, may land in that
pause and do not stop it: they start no run of their own. The sheet is
read first and `about.md` after it, just before the write. The write is an
ordinary rows change in the saver's own session, on the version that was read:
it can do nothing the saver could not, a sheet that moved on is left alone, and
the hand-over that clears the old ask and opens the next is every sheet save's.
Because the close lands after the answer, a tool that saved the sheet may find
its version one behind on its next save, and reads it again as after any other
edit.

**Known gap.** A sheet saved in the app (Approve, the sheet editor) goes through
the control plane and does not set this off. Planning then asks, as before, until
a tool saves the sheet or `about.md` is saved.

**Switch and log.** `CONTEXT_PLANNING_CLOSES = "on"`; anything else is off, and
rows already closed stay closed. Each run over an open planning row logs
`planning_close` with `closed`, or `open` and a reason code: `sheet`, `rule`,
`state`, `waiting_on`, `approvers`, `not_current`, `no_note`, `priority`,
`estimate`, `builder`, `code_row`, `code_owner`, `check_owner` are rules;
`typing` (a fact was typed over in the pause) and `changed` (the sheet moved on)
mean a later save has its turn; `refused` and `error` are
faults. Never a path or a word of either file.
