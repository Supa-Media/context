/**
 * Threads closed for a week leave their live mail notes by themselves (SUPA-292, `docs/decisions/note-mail-rows.md`,
 * "Old threads leave by themselves"): a batch of at most two notes, after an answer to an owner's open Agent Mail page
 * has gone out, at most once a minute in a workspace.
 *
 * It is the owner's `manage mail_archive`, note by note (`tools/mailArchive.js` `archiveOne`): the same plan, the same
 * save path, the same checks. The workspace's object cannot do it on its alarm, since a save that keeps a note's
 * history, backup copy, search and audit is made here, and the gateway's nightly cron acts for nobody, so it holds no
 * permission to write anyone's notes. An owner's own session already does.
 *
 * Off unless `CONTEXT_MAIL_TIDY` and `CONTEXT_MAIL_ROWS` are both on (`workspaceStore/mailRows/switch.js`).
 */

import { recordChange } from "../activity/record.js";
import { actorFor } from "../context/identity.js";
import { archiveRootFor } from "../mail/archive.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { DEFAULTS, TIME_BUDGET_MS, archiveOne } from "../tools/mailArchive.js";
import { CONSOLE_CLIENT_ID } from "../tools/notes/mailPerson.js";
import { mailTidyOn } from "../workspaceStore/mailRows/switch.js";

/** An owner in the app, at the tier `mail_archive` asks for; never an AI client, whose page this is not. */
const isOwnersApp = (session) =>
  session?.actorClientId === CONSOLE_CLIENT_ID && session.role === "owner" && session.scope === "private" && hasScope(session, SCOPE_WRITE) && actorFor(session).groupChat !== true;

/** One batch, or nothing. Answers how many notes were tidied, for the log and the tests. */
async function tidyOnce(store, session) {
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.tidy !== "function") return null;
  const next = await reader.client.mailRows.tidy(reader.judged);
  if (reader.settledBehind(next) || next?.served !== true || next.ok !== true || next.paths.length === 0) return null;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return null;

  // The person did none of this: it is not counted as notes they read or wrote.
  for (const count of ["markPersonActive", "countPersonNote", "countPersonUse"]) store[count] = undefined;
  store.actor = actorFor(session);
  const now = Date.now();
  const done = { notes: 0, closed_archived: 0, skipped: 0 };
  const stopped = [];
  for (const path of next.paths) {
    if (Date.now() - now >= TIME_BUDGET_MS) break;
    const row = await archiveOne(store, session.scope, privacy.rules, privacy.overrides, { path, root: archiveRootFor(now), dryRun: false, now }, DEFAULTS);
    if (row.archived !== true) {
      done.skipped += 1;
      // Which step stopped, for the log: never the sentence, which can name a note.
      stopped.push(row.step ?? "nothing_old");
    } else {
      done.notes += 1;
      done.closed_archived += row.closedArchived;
    }
  }
  if (done.notes > 0) await recordChange(store, "mail_archive", session.scope, [], { ...done, automatic: true, team_visible: false });
  return stopped.length > 0 ? { ...done, stopped } : done;
}

/** Starts a batch behind `answer`, the page's own response, and never holds it, fails it or changes it. */
export function tidyMailBehind(answer, store, session) {
  if (!mailTidyOn(store?.env) || typeof store.defer !== "function" || !isOwnersApp(session)) return;
  const work = Promise.resolve(answer)
    .then((response) => (response?.ok === true ? tidyOnce(store, session) : null))
    .then((done) => done !== null && console.log(JSON.stringify({ event: "mail_tidy", ...done })))
    .catch((error) => console.error(JSON.stringify({ event: "mail_tidy_failed", error: String(error?.name ?? "Error").slice(0, 40) })));
  store.defer(work);
}
