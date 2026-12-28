/**
 * Agent Mail's off switch for the workspace object (SUPA-292): `CONTEXT_MAIL_ROWS = "on"` keeps the rows and serves
 * reads from them; anything else leaves mail exactly as it was, with no table made. Off until the rows have been
 * checked against the notes in production, then on, then this file goes.
 *
 * Who sees the new page is a separate switch, the feature flag `mail.agent-mail-app` (`flags.cjs`).
 */

const on = new WeakSet();

/** Whether `env` turns the rows on. */
export function mailRowsOn(env) {
  return String(env?.CONTEXT_MAIL_ROWS ?? "").trim().toLowerCase() === "on";
}

/**
 * Whether threads closed for a week leave their notes by themselves (`live/mailTidy.js`): `CONTEXT_MAIL_TIDY = "on"`,
 * and only with the rows on, because the page before them stops showing a thread once it has moved.
 */
export function mailTidyOn(env) {
  return mailRowsOn(env) && String(env?.CONTEXT_MAIL_TIDY ?? "").trim().toLowerCase() === "on";
}

/**
 * Whether every message is an Ask, an Answer, an Accept or an Update (SUPA-493,
 * `docs/decisions/note-mail-four-messages.md`): `CONTEXT_FOUR_MESSAGES = "on"`, and only with the rows on, which hold
 * who has an answer to accept. Off, lines are sent as before; the ones already answered are still read right.
 */
export function fourMessagesOn(env) {
  return mailRowsOn(env) && String(env?.CONTEXT_FOUR_MESSAGES ?? "").trim().toLowerCase() === "on";
}

const four = new WeakSet();
/** The same for one object's SQL, set beside the rows. */
export function setFourMessages(sql, enabled) {
  if (enabled) four.add(sql);
  else four.delete(sql);
}
export const fourMessagesHere = (sql) => four.has(sql);

/** Turn the rows on or off for one object's SQL (the workspace object, from its env; a test, by hand). */
export function setMailRows(sql, enabled) {
  if (enabled) on.add(sql);
  else on.delete(sql);
}

/** Whether the rows are kept for this object's SQL. */
export const mailRowsEnabled = (sql) => on.has(sql);
