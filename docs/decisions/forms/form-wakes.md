# Form wakes (A3)

Forms cut A3 (signed off by the owner and the forms lead, 2026-12-04; `@supa projects/forms-and-tables/about.md`):
when rows are added or changed in a form's answer sheet, the owner's Tex is woken with one turn that names the row
ids, never the row values. Tex reads the rows itself, at its own clearance, and follows the form's playbook.

- **Only `forms/<name>/<name>.csv` wakes Tex.** A sheet wakes only when a form note `<name>.md` names it as its
  `responses:` and the sheet is exactly `forms/<name>/<name>.csv`, beside its playbook
  `forms/<name>/<name>.playbook.md`. Any other `.csv` a form names is still a valid answer sheet (cut A2 does not
  restrict the path), but it never wakes Tex: its changes are logged `path_mismatch` and dropped. A sheet no form
  names wakes nothing and is not logged.
- **Ids, never values.** The turn carries the form, sheet and playbook paths, the row ids (the `Id` column, matched
  in any case; the 1-based row number only when there is none), whether each was `added` or `changed`, and
  `batched`. A deleted row wakes nothing. The object keeps row ids and hashes of rows, never a value, and each log
  line is `{event: "form_rows_wake", outcome, rows, batched}` with no path, name, id or value.
- **Grouped over two minutes.** A form's rows go two minutes after the first of them, so rows that land together
  ride one turn.
- **At most twelve wakes a form in a rolling hour.** Past that, rows wait and go together at the next free slot,
  `batched: true`; so does any wake carrying rows held past their two minutes. One turn carries at most 500 ids; the
  rest take the next slot.
- **First sight is a baseline.** Rows in a sheet before a form named it, by their `At` stamp, wake nothing.
- **Never for rows Tex wrote: the loop guard.** Only the gateway knows who saved, so it hands every sheet save to the
  workspace object (`ws.form.saved`) and marks one that a Tex session made as its own edit (`write_note` or a
  sheet's `rows`); the object drops a marked save's rows and never wakes them. A mark may also arrive on its own for
  a save already seen (`ws.form.own`), and still drops those rows before the flush. The guard is keyed on who
  saved and the save's etag, never on the content. The twelve-an-hour cap bounds any loop that gets past it.
- **`submit_form` through a Tex session wakes.** Tex entering a person's answer (`submit_form`, `update_submission`,
  `retract_submission`, `vote_form`) records a respondent's answer, so it is not marked and it wakes like anyone
  else's.
- **A person's own workspace only, in this cut.** The owner is `person:<workspaceId>`. A form in a shared workspace
  wakes nothing (`team_form`) and keeps nothing pending; the follow-up wakes the member who published the form, by
  id only, and nobody once that member has left (`formWakeOwner`).
- **Behind a flag.** `CONTEXT_FORMS_WAKE = "on"` turns it on, set for staging, previews and production (production
  since 2026-12-07, Dev: staging's live check showed the gateway send the wake; Tex's receiver answering
  `unavailable` there is Tex's to fix and does not hold back bot handlers). Off, the object writes nothing for it and the gateway hands nothing over. Tex's own `TEX_FORMS_PLAYBOOK` has
  been on in production since 2026-12-05. The wake is `env.TEXTING.formRows({workspaceId, owner, body})`; a gateway without it (a
  self-hosted one, or before Tex's side deploys), a refusal or a failure is logged by code and that batch is
  dropped, never retried.

**Any bot can be a form's handler** (Dev, 2026-12-07: "the playbook and waking part shouldn't just work for Tex, it
should work for any bot connected to the mcp"). The playbook's front matter names who handles the form's answers:
`handler: grok-bot`, a comma list, or `handlers: [grok-bot, tex]`, by a bot card's holder name or mail name. Each bot
named there gets a signed webhook call of type `form` through its saved bot webhook (`functions/botHooks.ts`), with
the form, sheet and playbook paths and the row ids, never a value; it reads the rows at its own clearance and does
what the playbook says. Tex is woken then only when the list names `tex`; a playbook naming nobody keeps the default,
Tex. A bot handler works in a shared workspace too. It hears of **added** rows only, so a bot that writes back to its
own sheet (a `done` column) never calls itself; the twelve-an-hour cap still bounds the form. A name with no bot card
here reaches nobody and is logged `handler_unknown`. The control plane holds a form call to the form's own three
files (`forms/<name>/<name>.md`, `.csv`, `.playbook.md`) and to row ids (`lib/gatewayRoutes/botMail.ts`), so a caller
holding only the gateway's secret can point a bot at nothing else. `apps/mcp/test/formRowsHandlers.test.mjs` and the
form case in `apps/convex/__tests__/botHooks.test.ts` fail on each (sabotaged: the added-only rule).

**Where it sees a save.** A sheet's bytes live in the files bucket, not in the workspace object, so the object's own
save path never sees one: the gateway hands over each sheet a tool call saves, and since 2026-12-31 each one the
app's sheet editor saves (`apps/mcp/src/live/sheetWrite.js`). A save made by the control plane (a collect link, the
console's form submit, an app's sheet save the gateway handed back) does not pass through the gateway, so the file
operation hands it over itself (`functions/lib/formWakeHandOver.ts`, 2026-12-07): the `form`, `sheetAppend` and
`write` operations keep each sheet they save in memory for the length of the operation and call `ws.form.saved`
through the object's door once the write has landed, `own: false`. The text is never a scheduled job's argument, so
no answer is held in the control plane; every such sheet is handed over whether or not a form names it, so a public
submission's time does not say whether its form wakes anybody; and a hand-over that fails or takes over two seconds is
one lost wake, never a failed submission.

**What a "simplification" would cost.** Keying the guard on content lets a playbook that rewrites rows wake itself
forever; dropping the mark sends Tex its own edits; sending values puts answers in a turn and its logs. Dropping the
path rule sends a wake Tex refuses. `apps/mcp/test/formRowsWake.test.mjs` fails on each (sabotaged: the mark, the
own-row drop, the cap).
