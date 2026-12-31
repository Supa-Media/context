/**
 * One answer kept in two places: a line in a folder's own mail, from the seat that gave it, and one row of a sheet in
 * the same folder, with the activity line a save of that sheet adds. The app says which row and what it becomes; this
 * writes both, or says plainly what it did not write (docs/decisions/app-and-console/seat-checks.md).
 *
 * It is this one step and no more: not a way for an app to save outside its limits, and not a workflow. One row of one
 * sheet changes, the mail is the folder's own, and nothing here names an app.
 *
 *  - **Everything that can be refused is refused first.** The sheet is read, `plan` answers the row from it, and the
 *    sheet's save is run up to its first write (`checkOnly`): who may write there, its version and every app's own save
 *    rules. Only then is the mail posted.
 *  - **The mail is posted once.** Its line carries `run`, and a second try finds it there. So an answer whose row could
 *    not be saved is finished by sending it again.
 *  - **Its own ceiling.** An app call may write 8 times. An answer needs up to 14 with every retry used, and up to 26 in
 *    a workspace whose notes are not in its object, where each save also writes `activity.md`. It gets `LIMITS` and no
 *    more, and logs what it used as `answer_recorded`. It takes the call's own store, never one an app is held to.
 *  - **`plan` only looks.** It is the app's, so it is given a store that refuses every write.
 *  - **Who answered is never the app's to say.** Every read and write is the caller's own, and the audit names them and
 *    the app. What the app passes has no field for either, and the mail is signed `<seat>-subagent`.
 */
import projectMail from "../../../../packages/shared/src/projectMail.cjs";
import { boundedStore, isBounded, readOnly, spentOf } from "../apps/budget.js";
import { isEncryptedNote } from "../encryption/format.js";
import { canSee } from "../privacy/engine.js";
import { parseSheet } from "../sheets/csv.js";
import { parseRead } from "../tools/notes/comment.js";
import { toolReadNote } from "../tools/notes/read.js";
import { isConflict, lineOf, mailTier, postFromSeat, senderOf, textOf, TRIES } from "../tools/notes/seatSubagent.js";
import { readSheet } from "../tools/notes/sheetRows.js";
import { toolWriteNote } from "../tools/notes/write.js";

export const LIMITS = Object.freeze({ reads: 96, writes: 32 });

const said = (error) => (error?.code === "WRITE_BUDGET_EXCEEDED" ? "this answer reached its limit" : "Context could not finish it just now");

/** Whether `next` is `text` with cells of the one row `id` changed, and at most columns added. */
export function changesOneRow(text, next, id) {
  const [before, after] = [text, next].map((each) => parseSheet(each));
  if ([before, after].some((sheet) => sheet.tooLarge || sheet.errors.length) || before.rows.length !== after.rows.length) return false;
  const names = before.columns.map(({ name }) => name);
  if (before.columns.some(({ type }, at) => after.columns[at]?.type !== type)) return false;
  const key = names.find((name) => name.trim().toLowerCase() === "id");
  if (key === undefined || names.some((name, at) => after.columns[at]?.name !== name)) return false;
  const added = after.columns.slice(names.length).map(({ name }) => name);
  const cell = (row, name) => String(row[name] ?? "").trim();
  return before.rows.filter((row) => cell(row, key) === id).length === 1 && before.rows.every((row, at) => {
    const then = after.rows[at];
    if (cell(row, key) === id) return cell(then, key) === id;
    return names.every((name) => cell(row, name) === cell(then, name)) && added.every((name) => cell(then, name) === "");
  });
}

/**
 * Records one answer for `row` of `sheet`, a sheet in `folder`. `plan({text, etag}, access)` answers, from the sheet as
 * it stands, `{content, seat, to, line, run, summary, eventId}`: the sheet with that row's new cells, the seat that answered
 * (`seatOf`), the mail name it goes to (null: everyone), the mail's line ending in the mark `run`, what the note's
 * history says of it and the id of its activity line. Or `{over: ...}`, when the row does not wait for this answer.
 * `agrees(line)` is whether a line posted for the same run before gave the same answer.
 *
 * → `{saved: true, activity}` (`activity` false when the sheet's own activity line was not kept), or one of these, each
 * with `mailed`, whether the answer is in the mail (null: not known): `{over}`, what `plan` answered; `{there}`, another answer
 * already posted for this run; `{error}`, why it is not saved, with `unasked` when the mail was not looked at.
 */
export async function recordAnswer([store, ...authority], { app, folder, sheet, row, agrees }, plan, { options = {}, now }) {
  if (isBounded(store)) throw new Error("An answer is recorded on the call's own store");
  const cost = boundedStore(store, LIMITS);
  const access = [cost, ...authority];
  const done = (outcome, name) => {
    console.log(JSON.stringify({ event: "answer_recorded", app, outcome: name, mailed: outcome.mailed, ...spentOf(cost) }));
    return outcome;
  };
  if (!sheet.startsWith(`${folder}/`) || sheet.slice(folder.length + 1).includes("/")) throw new Error("An answer's sheet is in its own folder");
  let activity = true;
  const save = ({ content, etag, summary, eventId }, more) =>
    toolWriteNote(...access, { path: sheet, content, expected_etag: etag, summary }, { ...options, ...more, record: { details: { app } }, eventId, onSheetSaved: (kept) => { activity = kept; } });

  /** The sheet as it stands with the answer's row in it, or `{over}` or `{error}`. */
  const planned = async () => {
    const current = await readSheet(...access, sheet);
    if (!current) return { error: `not found: ${sheet}` };
    const next = await plan(current, [boundedStore(cost, readOnly), ...authority]);
    if (next.over !== undefined || next.error) return next;
    if (!changesOneRow(current.text, next.content, row)) return { error: `${sheet} is not saved: this answer would change more than the row ${row}. Give every row an id of its own, then try again` };
    return { ...next, etag: current.etag };
  };

  /** Whether the mail holds this run's answer as it is stored: its line, undefined, or null where the caller can't be told. */
  const inMail = async ({ seat, run }) => {
    const path = projectMail.projectMailPath(folder);
    if (!canSee(path, ...authority)) return null;
    try {
      const note = await cost.get(path);
      if (!note) return undefined;
      const stored = await note.text();
      if (!isEncryptedNote(stored)) return lineOf(stored, senderOf(seat), run);
      const read = await toolReadNote(...access, path);
      return read?.isError ? null : lineOf(parseRead(read)?.body ?? "", senderOf(seat), run);
    } catch {
      return null;
    }
  };

  let mailed = null;
  try {
    let next;
    for (let attempt = 0; ; attempt += 1) {
      next = await planned();
      if (next.over !== undefined || next.error) return done({ ...next, mailed, unasked: true }, next.error ? "refused" : "not_waiting");
      const tier = mailTier(access, { folder, path: sheet });
      // An answer sent before may be in the mail already, so what is refused now says so.
      const refuse = async (error) => {
        const there = await inMail(next);
        return done({ error, mailed: there === null ? null : there !== undefined }, "refused");
      };
      if (tier.error) return await refuse(tier.error);
      const checked = await save(next, { checkOnly: true });
      if (!checked?.isError) break;
      if (!isConflict(checked) || attempt + 1 >= TRIES) return await refuse(textOf(checked));
    }

    const { seat, to, line, run, summary } = next;
    if (!line.endsWith(run)) throw new Error("An answer's line ends in its mark");
    const post = () => postFromSeat(access, { folder, path: sheet, seat }, { to, line, run, summary, details: { app } }, now);
    // A failure can come after the line was kept (its audit entry, a lost answer): asked once more, the line is found.
    let posted = await post().catch(() => post()).catch((error) => ({ error: said(error) }));
    if (posted.error) {
      // A save can fail after its text was kept, so what is stored decides what is said: null where it can't be read.
      const there = await inMail(next);
      if (!there) return done({ error: posted.error, mailed: there === null ? null : false }, "not_mailed");
      posted = { there };
    }
    mailed = true;
    if (posted.there && !agrees(posted.there)) return done({ there: posted.there, mailed }, "answered_before");

    for (let attempt = 0; ; attempt += 1) {
      const saved = await save(next).catch((error) => ({ isError: true, thrown: error }));
      if (!saved?.isError) return done({ saved: true, mailed, activity }, activity ? "saved" : "saved_without_activity");
      if (!saved.thrown && !isConflict(saved)) return done({ error: textOf(saved), mailed }, "not_saved");
      // Somebody else changed the sheet, or this save's end was lost: the answer stands while the row still waits for it.
      next = await planned();
      if (next.over !== undefined || next.error) return done({ ...next, mailed }, "over");
      if (attempt + 1 >= TRIES) return done({ error: saved.thrown ? said(saved.thrown) : "the sheet kept changing", mailed }, "not_saved");
    }
  } catch (error) {
    return done({ error: said(error), mailed }, "failed");
  }
}
