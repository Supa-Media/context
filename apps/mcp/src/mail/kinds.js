/**
 * What a mail line's kind asks of whoever it reaches, decided in one place (`projects/legible-messaging-state`,
 * 2026-12-01). A line is `note`, `ask` or `interrupt` (`packages/shared/src/mail.cjs`). An interrupt is an ask that
 * must be read now: it stops a job only where its sender may stop it (`deliver.js`), and everywhere else, a machine's
 * inbox, a job handed mail, a bot's queue, it counts as an ask. Before this, `deliver.js` made it an ask, while
 * `machines/jobRoutes.js` made it a note and `workspaceStore/botMail.js` did not count it as an ask, so the same line
 * was counted two ways.
 */

/** `"ask"` for a line that needs an answer (`ask` or `interrupt`), `"note"` for any other. */
export function deliveredKind(mailKind) {
  return mailKind === "ask" || mailKind === "interrupt" ? "ask" : "note";
}
