/**
 * `mail_archive` (`manage` action `mail_archive`): threads closed for a week or more moved out of their live mail notes
 * (SUPA-292). The plan for one note is `mail/archive.js`; this runs it over every agent mail note (or those in
 * `prefixes`), as the owner.
 *
 * A whole-note save never rewrites mail (`notes/writeMail.js`), so this is the one other place that does, as an owner's
 * redact is (`notes/redact.js`): through `toolWriteNote` with `mailOwn`, so each write keeps the note's history, facts,
 * backup copy, search and audit as any save does. For each note:
 *
 *   1. its text is read, and the plan made; a plan whose threads would read differently is not written (`mismatch`);
 *   2. the lines that leave are added to the note's archive copy, `<root><same path>`, or the next part of it once that
 *      is full, at the source's own visibility, `team` only where the source reads `team` and `private` otherwise (a note
 *      held back to a group or a person is archived private: never wider);
 *   3. only once that copy is written, and read back byte for byte, is the live note rewritten, against the version read
 *      in step 1, so a line that lands meanwhile is never lost (the next run finishes it, and adds no line twice).
 *
 * Dry run is the default and writes nothing. One activity entry per run carries the counts, never a path or a word.
 *
 * What one call may hold (`docs/decisions/note-mail.md`, "Why the archive ran out of memory"): on 2026-12-05 every run
 * of more than two notes killed its gateway isolate, which had about 60 MB to spare beside a token counter since
 * removed, and which held every note's saves at once. So a call archives `limit` notes, two unless asked for more; each
 * moves at most `MOVE_BYTES` into a copy of at most `COPY_BYTES`; the notes are listed by their thread counts only; a
 * note with nothing old is passed over without a read; and a run stops before it starts a note once it read
 * `BYTE_BUDGET` of mail or spent `TIME_BUDGET_MS`, naming the rest as `left`. `status: true` reads no note at all.
 *
 * Only a workspace owner, from a connection with full access, as a person's own grant (never a group chat's).
 */

import { toolMailRows } from "./mailRowsCheck.js";
import { recordChange } from "../activity/record.js";
import { ARCHIVE_ROOT, addToCopy, archiveRootFor, copyPath, isAgentMailNote, planArchive, sameMail, threadCounts } from "../mail/archive.js";
import { toolReadNote } from "./notes/read.js";
import { toolWriteNote } from "./notes/write.js";
import { toolError, toolText } from "./results.js";
import { toolMailBotPairs } from "./mailBotPairs.js";
import { toolMailAreas } from "./mailAreas.js";

const NOT_YOURS = "refused: only an owner of this workspace, from a connection with full access, can archive its mail. Nothing was changed.";
const PREFIX = /^(?:[^/]+\/)*mail\/$/;
/** The most mail folders one call names, as `ws.mail.threads` takes them. */
const MAX_PREFIXES = 400;
/**
 * Notes one run archives before it answers: the rest are named as left, and the next run goes on with them. Two is what
 * production has carried every time; more is for a caller who asks.
 */
export const DEFAULT_LIMIT = 2;
export const MAX_LIMIT = 200;
/**
 * Mail one run reads, in bytes of the notes' own text, before it stops starting notes. The first note of a run is always
 * archived, however large, so every run gets on.
 */
export const BYTE_BUDGET = 512 * 1024;
/** Time one run spends before it stops starting notes, well inside a request's limits. */
export const TIME_BUDGET_MS = 20_000;
/** Parts one note's mail of one month may fill. */
const MAX_PARTS = 99;

/** The caller owns the context the call reached, as a person's own grant at the private tier. */
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;

function argsProblem(args) {
  const known = new Set(["dry_run", "prefixes", "root", "limit", "status", "bot_pairs", "areas"]);
  const unknown = Object.keys(args).filter((key) => !known.has(key));
  if (unknown.length) return `mail_archive takes dry_run, prefixes, root, limit and status, not ${unknown.join(", ")}.`;
  if (args.status !== undefined && typeof args.status !== "boolean") return "status is true (say what is left and the open asks, read no note) or false.";
  if (args.status === true && args.dry_run === false) return "status reads no note and writes nothing: leave out dry_run: false, or status.";
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_LIMIT)) return `limit is how many notes one run archives, 1 to ${MAX_LIMIT}.`;
  if (args.dry_run !== undefined && typeof args.dry_run !== "boolean") return "dry_run is true (the default: count, write nothing) or false (archive).";
  if (args.prefixes !== undefined) {
    if (!Array.isArray(args.prefixes) || args.prefixes.length === 0 || args.prefixes.length > MAX_PREFIXES) return `prefixes is a list of 1 to ${MAX_PREFIXES} mail folders, such as "areas/devops/mail/".`;
    if (!args.prefixes.every((prefix) => typeof prefix === "string" && PREFIX.test(prefix) && !prefix.startsWith("archive/"))) return 'each prefix is a mail folder ending in mail/, such as "areas/devops/mail/", outside archive/.';
  }
  if (args.root !== undefined && (typeof args.root !== "string" || !ARCHIVE_ROOT.test(args.root))) return 'root is an archive folder such as "archive/mail-2026-12/".';
  return null;
}

/** A note as `toolReadNote` opens it for this caller: `{ text, etag, visibility }`, `{ missing: true }`, or `{ error }`. */
export async function readNote(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  const said = read.content?.[0]?.text ?? "";
  if (read.isError) return /^not found/.test(said) ? { missing: true } : { error: "could not be read" };
  const opened = read.opened;
  if (!opened || typeof opened.text !== "string" || opened.path !== path) return { error: "is not a text note at that path" };
  if (opened.encrypted) return { error: "is encrypted" };
  const etag = /^etag: (\S+)$/m.exec(said)?.[1];
  const visibility = /^visibility: (\S+)$/m.exec(said)?.[1];
  if (!etag || !visibility) return { error: "could not be read" };
  return { text: opened.text, etag, visibility };
}

/** A save's refusal, one line and short: the save path's own words, which name paths and rules, never a note's text. */
export const refusalOf = (result) => String(result?.content?.[0]?.text ?? "refused").split("\n")[0].slice(0, 200);

export const DEFAULTS = {
  read: readNote,
  write: (store, scope, rules, overrides, args) => toolWriteNote(store, scope, rules, overrides, args, { mailOwn: true }),
  record: recordChange,
  now: () => Date.now(),
  /** The clock a run's time budget is kept by (the date the archive root is named from is `now`). */
  clock: () => Date.now(),
};

/**
 * The note's archive copy that takes `lines`, as `{ archivePath, was, text }` (`was` the copy as read, `text` with them
 * added), or `{ skipped }`. Parts are read one at a time, and only the one that takes the lines is kept.
 */
async function copyFor(store, scope, rules, overrides, { root, path, lines }, deps) {
  for (let part = 1; part <= MAX_PARTS; part += 1) {
    const archivePath = copyPath(root, path, part);
    const was = await deps.read(store, scope, rules, overrides, archivePath);
    if (was.error) return { skipped: `the archive copy ${was.error}` };
    const next = addToCopy(was.text ?? null, lines, path);
    if (next.full !== true) return { archivePath, was, text: next.text };
  }
  return { skipped: "its archive copies for this month are full" };
}

/**
 * Archive one note's old threads, or say why not: a row of `{ path, archivePath, openBefore, openAfter, closedArchived }`
 * with `skipped` or `archived: true` (or, in a dry run, `wouldArchive: true`). `step` is where one that was left stopped.
 */
export async function archiveOne(store, scope, rules, overrides, { path, root, dryRun, now }, deps) {
  const row = { path, archivePath: copyPath(root, path), openBefore: 0, openAfter: 0, closedArchived: 0 };
  const source = await deps.read(store, scope, rules, overrides, path);
  if (source.missing || source.error) return { ...row, skipped: source.missing ? "not found" : `the note ${source.error}`, step: "read" };
  const plan = planArchive(source.text, { now });
  Object.assign(row, { openBefore: plan.openBefore ?? 0, openAfter: plan.openAfter ?? 0, closedArchived: plan.closedArchived ?? 0 });
  // Nothing old (the listing said otherwise a moment ago): nothing to do, and the archive copy is not read.
  if (plan.skip) return { ...row, skipped: plan.skip };
  const left = (why, step) => ({ ...row, openAfter: row.openBefore, skipped: why, step });
  if (plan.mismatch) return left(`left as it is: ${plan.mismatch}`, "plan");
  const copy = await copyFor(store, scope, rules, overrides, { root, path, lines: plan.lines }, deps);
  if (copy.skipped) return left(copy.skipped, "copy");
  row.archivePath = copy.archivePath;
  if (dryRun) return { ...row, wouldArchive: true };

  if (copy.was.text !== copy.text) {
    // A new copy takes the note's own visibility; one already there is narrowed if the note is, and never widened.
    const team = source.visibility === "team" && (copy.was.missing || copy.was.visibility === "team");
    const put = await deps.write(store, scope, rules, overrides, {
      path: copy.archivePath,
      content: copy.text,
      visibility: team ? "team" : "private",
      ...(team ? { confirm_team_publish: true } : {}),
      ...(copy.was.etag ? { expected_etag: copy.was.etag } : {}),
      summary: "archived mail threads closed for a week",
    });
    if (put.isError) return left(`the archive copy could not be written: ${refusalOf(put)}`, "copy_save");
    const back = await deps.read(store, scope, rules, overrides, copy.archivePath);
    if (!sameMail(copy.text, back.text)) return left("the archive copy did not read back with the same mail", "read_back");
  }
  const live = await deps.write(store, scope, rules, overrides, { path, content: plan.text, expected_etag: source.etag, summary: "moved mail threads closed for a week to the archive" });
  if (live.isError) {
    const said = live.content?.[0]?.text ?? "";
    return left(/^conflict/.test(said) ? "the note changed meanwhile: its copy is archived, run again to finish it" : `the live note could not be written: ${refusalOf(live)}`, "note_save");
  }
  return { ...row, archived: true, ...(plan.oldLeft > 0 ? { oldLeft: plan.oldLeft } : {}) };
}

/** A listed note's counts: as the object answered them, or counted from its threads (an object not yet asked `counts`). */
const countsOf = (note) => note.counts ?? threadCounts(Array.isArray(note.threads) ? note.threads : []);

export async function toolMailArchive(store, scope, rules, overrides, args = {}, deps = DEFAULTS) {
  const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  // Bot-to-bot mail moved into one note per pair (`mailBotPairs.js`), run the same way.
  if (given.bot_pairs === true) return toolMailBotPairs(store, scope, rules, overrides, given);
  // Areas take no mail (`mailAreas.js`): each area's mail moved out, its open threads to pair and group notes.
  if (given.areas === true) return toolMailAreas(store, scope, rules, overrides, given);
  // Agent Mail's rows: how far their fill is, and the rows compared with the notes (`mailRowsCheck.js`).
  if (given.rows !== undefined) return toolMailRows(store, scope, given);
  const problem = argsProblem(given);
  if (problem) return toolError(problem);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  const status = given.status === true;
  const dryRun = status || given.dry_run !== false;
  const now = deps.now();
  const started = deps.clock();
  const root = given.root ?? archiveRootFor(now);
  const listed = (await store?.objectMail?.threads?.(given.prefixes ?? null, { all: true, counts: true })) ?? null;
  if (listed === null) return toolError("Not run: this workspace's notes have not moved into its workspace object yet, or it could not be read just now. Nothing was changed.");

  // Only what a run needs of the listing is kept: each mail note's counts and size, and the workspace's open asks.
  const listedNotes = Array.isArray(listed.notes) ? listed.notes : [];
  const truncated = listed.truncated === true;
  const unreadable = listedNotes.filter((note) => note.path === null).length;
  const openAsks = listedNotes.reduce((sum, note) => sum + countsOf(note).waiting, 0);
  const mine = new Map();
  for (const note of listedNotes) {
    if (!isAgentMailNote(note.path) || note.path.startsWith("tex/") || mine.has(note.path)) continue;
    mine.set(note.path, { old: countsOf(note).old, bytes: Number.isFinite(note.bytes) ? note.bytes : 0 });
  }
  const todo = [...mine.keys()].filter((path) => mine.get(path).old > 0).sort();
  const nothingToArchive = mine.size - todo.length;

  if (status) {
    const answer = { served: true, status: true, root, toArchive: todo.length, closedLeft: todo.reduce((sum, path) => sum + mine.get(path).old, 0), nothingToArchive, openAsks, ...(truncated ? { truncated: true } : {}), ...(unreadable ? { unreadable } : {}) };
    const head = `${todo.length} mail note${todo.length === 1 ? "" : "s"} still hold threads closed for a week or more (${answer.closedLeft} in all), ${nothingToArchive} have none; open asks across the workspace's mail: ${openAsks}.`;
    return toolText(`${head}\n\n${JSON.stringify(answer, null, 2)}`);
  }

  const limit = given.limit ?? DEFAULT_LIMIT;
  const notes = [];
  let archivedCount = 0;
  let bytes = 0;
  let left = 0;
  let stopped = null;
  for (const path of todo) {
    // A dry run writes nothing and reads every note left. A run stops before a note once it archived `limit`, or
    // (having archived one) once its time is spent or the note would take it past its share of mail.
    if (stopped === null && !dryRun) {
      if (archivedCount >= limit) stopped = "limit";
      else if (archivedCount > 0 && deps.clock() - started >= TIME_BUDGET_MS) stopped = "time";
      else if (archivedCount > 0 && bytes + mine.get(path).bytes > BYTE_BUDGET) stopped = "size";
    }
    if (stopped !== null) {
      left += 1;
      continue;
    }
    let row;
    try {
      row = await archiveOne(store, scope, rules, overrides, { path, root, dryRun, now }, deps);
    } catch (error) {
      // A save path that failed outright (the control plane away, an object busy) ends the run here, with what it did
      // said; the note is as the next run finds it, which reads it again (an archive copy written is checked then).
      row = { path, archivePath: copyPath(root, path), openBefore: 0, openAfter: 0, closedArchived: 0, skipped: `not finished: the save failed (${String(error?.name ?? "Error").slice(0, 40)}); run again to go on` };
      stopped = "error";
    }
    notes.push(row);
    bytes += mine.get(path).bytes;
    if (row.archived) archivedCount += 1;
    // A long history leaves its note a share at a time: this one is not done.
    if (row.oldLeft > 0) left += 1;
  }
  if (left > 0) stopped ??= "size";

  const done = notes.filter((note) => (dryRun ? note.wouldArchive : note.archived));
  const totals = {
    notes: done.length,
    openBefore: notes.reduce((sum, note) => sum + note.openBefore, 0),
    openAfter: notes.reduce((sum, note) => sum + note.openAfter, 0),
    closedArchived: done.reduce((sum, note) => sum + note.closedArchived, 0),
    skipped: notes.length - done.length,
  };
  // The workspace's open asks before this run and after it: what every view counts, the same unless a note was wrong.
  const openAsksAfter = openAsks - totals.openBefore + totals.openAfter;
  const spent = { ms: Math.max(0, deps.clock() - started), kb: Math.round(bytes / 1024) };
  if (!dryRun) {
    await deps.record(store, "mail_archive", scope, [], { notes: totals.notes, open_before: totals.openBefore, open_after: totals.openAfter, closed_archived: totals.closedArchived, skipped: totals.skipped, left, team_visible: false }).catch(() => {});
  }
  const answer = {
    served: true, dryRun, root, notes, totals, openAsks: { before: openAsks, after: openAsksAfter }, nothingToArchive, spent,
    ...(left ? { left, stopped } : stopped ? { stopped } : {}),
    ...(truncated ? { truncated: true } : {}),
    ...(unreadable ? { unreadable } : {}),
  };
  const head = dryRun
    ? `Dry run, nothing written: ${totals.closedArchived} threads closed for a week would move out of ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} to ${root}, open asks ${totals.openBefore} before and ${totals.openAfter} after. Run it with args { dry_run: false } to archive.`
    : `Moved ${totals.closedArchived} threads closed for a week out of ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} to ${root}, open asks ${totals.openBefore} before and ${totals.openAfter} after.`;
  const more = [
    ...(nothingToArchive ? [`${nothingToArchive} mail notes hold no thread closed for a week and were not read.`] : []),
    ...(totals.skipped ? [`${totals.skipped} skipped (each says why below).`] : []),
    ...(left ? [`${left} mail notes are left for the next run (this one stopped at its ${stopped === "limit" ? "limit" : stopped === "time" ? "time" : stopped === "size" ? "share of mail" : "first failure"}): call it again with the same args to go on.`] : []),
    ...(truncated ? ["More mail notes are left than one run reads: run it again, or name prefixes."] : []),
    ...(unreadable ? [`${unreadable} mail notes this connection may not open were left alone.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify(answer, null, 2)}`);
}
