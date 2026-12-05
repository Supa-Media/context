/**
 * `mail_archive` (`manage` action `mail_archive`): existing agent mail archived and started fresh, open asks carried
 * over (`projects/mail-threading/appendix.md` §4; approved by Seyi and Sayo, 2026-12-02). The plan for one note is
 * `mail/archive.js`; this runs it over every agent mail note (or those in `prefixes`), as the owner.
 *
 * A whole-note save never rewrites mail (`notes/writeMail.js`), so this is the one other place that does, as an owner's
 * redact is (`notes/redact.js`): through `toolWriteNote` with `mailOwn`, so each write keeps the note's history, facts,
 * backup copy, search and audit as any save does. For each note:
 *
 *   1. its text is read, and the plan made; a plan whose threads would read differently is not written (`mismatch`);
 *   2. the whole text is written to `<root><same path>`, at the source's own visibility, `team` only where the source
 *      reads `team` and `private` otherwise (a note held back to a group or a person is archived private: never wider);
 *   3. only once that copy is written, and read back byte for byte, is the live note rewritten, against the version read
 *      in step 1, so a line that lands meanwhile is never lost (the next run finishes it).
 *
 * Dry run is the default and writes nothing. A note already archived this month, with nothing closed left, is
 * skipped, so a second run changes nothing. One activity entry per run carries the counts, never a path or a word.
 *
 * One call must fit one gateway request (2026-12-05: a run of 10 on @supa ended in Cloudflare's 1102, "Worker exceeded
 * resource limits", after 2 notes). So the notes are listed by their thread counts only (`ws.mail.threads` with
 * `counts`), never every thread of every note held for the whole run; a note with nothing closed is passed over without
 * a read, its archive copy included; and a run stops before it starts a note once it archived `limit` notes, read
 * `BYTE_BUDGET` of mail, or spent `TIME_BUDGET_MS`, naming the rest as `left` for the next call. `status: true` reads
 * no note at all: how many are left, and the workspace's open asks, for watching a run go.
 *
 * Only a workspace owner, from a connection with full access, as a person's own grant (never a group chat's).
 */

import { recordChange } from "../activity/record.js";
import { deferredWork } from "../mcp/usage.js";
import { meaningBuildBehind } from "../search/meaning/objectMeaning.js";
import { ARCHIVE_ROOT, archiveCovered, archiveRootFor, isAgentMailNote, planArchive, threadCounts } from "../mail/archive.js";
import { fingerprintOf, formatSkips, lastingSkip, parseSkips, skipsPathOf } from "../mail/archiveSkips.js";
import { toolReadNote } from "./notes/read.js";
import { toolWriteNote } from "./notes/write.js";
import { toolError, toolText } from "./results.js";

const NOT_YOURS = "refused: only an owner of this workspace, from a connection with full access, can archive its mail. Nothing was changed.";
const PREFIX = /^(?:[^/]+\/)*mail\/$/;
/** The most mail folders one call names, as `ws.mail.threads` takes them. */
const MAX_PREFIXES = 400;
/**
 * Notes one run archives before it answers (each is two saves through the whole save path, a control-plane round trip
 * among them): the rest are named as left, and the next run, which skips what is done, goes on with them.
 */
export const DEFAULT_LIMIT = 40;
export const MAX_LIMIT = 200;
/**
 * Mail one run archives, in bytes of the notes' own text, before it stops starting notes: each archived note is read
 * three times and saved twice, and its cost grows with its size (measured 2026-12-05, `mailArchive.test.mjs` header).
 * The first note of a run is always archived, however large, so every run gets on.
 */
export const BYTE_BUDGET = 512 * 1024;
/** Time one run spends before it stops starting notes, well inside a request's limits. */
export const TIME_BUDGET_MS = 20_000;
/**
 * Memory one run may add to the gateway isolate it runs in, by its own estimate, before it stops starting notes. The
 * isolate holds 128 MB and is shared with every other request it serves at the same time (2026-12-05: a run of 6 on
 * @supa ended in "Worker exceeded memory limit", and 19 other people's and bots' requests in that isolate died with
 * it), so a run keeps to a small share of it.
 */
export const MEMORY_BUDGET = 24 * 1024 * 1024;
/**
 * Heap one note's archiving holds at its peak, per byte of the note: its text, the plan, the read answers, the history
 * the object hands back for the bucket's backup copy and that copy's request, all at once. Measured at about 8 on the
 * gateway with its objects in one process (`mailArchive.test.mjs` header); four times that here, for the history a
 * real note has built up and the peaks a sampled measure misses.
 */
export const NOTE_PEAK_FACTOR = 32;
/** Heap each archived note leaves behind until the run answers (its row in the answer, its timings): measured under 50 KB. */
export const NOTE_KEPT_BYTES = 64 * 1024;
/** A run's memory by its estimate after `archived` notes, the largest `largest` bytes: one note's peak at a time, and every note's rest. */
export const memoryEstimate = ({ archived, largest }) => largest * NOTE_PEAK_FACTOR + archived * NOTE_KEPT_BYTES;

/** The caller owns the context the call reached, as a person's own grant at the private tier. */
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;

function argsProblem(args) {
  const known = new Set(["dry_run", "prefixes", "root", "limit", "status"]);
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
async function readNote(store, scope, rules, overrides, path) {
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
const refusalOf = (result) => String(result?.content?.[0]?.text ?? "refused").split("\n")[0].slice(0, 200);

const DEFAULTS = {
  read: readNote,
  write: (store, scope, rules, overrides, args) => toolWriteNote(store, scope, rules, overrides, args, { mailOwn: true }),
  record: recordChange,
  now: () => Date.now(),
  /** The clock a run's time budget is kept by (the date the archive root is named from is `now`). */
  clock: () => Date.now(),
};

/**
 * Archive one note, or say why not. `row` is `{ path, archivePath, openBefore, openAfter, closedArchived }` filled as
 * it goes; answers it with `skipped` or `archived: true` (or, in a dry run, `wouldArchive: true`).
 */
async function archiveOne(store, scope, rules, overrides, { path, archivePath, dryRun, now }, deps) {
  const row = { path, archivePath, openBefore: 0, openAfter: 0, closedArchived: 0 };
  const source = await deps.read(store, scope, rules, overrides, path);
  if (source.missing || source.error) return { ...row, skipped: source.missing ? "not found" : `the note ${source.error}` };
  const plan = planArchive(source.text, { archivePath, now });
  Object.assign(row, { openBefore: plan.openBefore ?? 0, openAfter: plan.openAfter ?? plan.openBefore ?? 0, closedArchived: plan.closedArchived ?? 0 });
  // Nothing closed (the listing said otherwise a moment ago): nothing to do, and the archive copy is not read.
  if (plan.skip) return { ...row, skipped: plan.skip };
  if (plan.mismatch) return { ...row, openAfter: plan.openBefore, skipped: `left as it is: ${plan.mismatch}` };
  const archived = await deps.read(store, scope, rules, overrides, archivePath);
  if (archived.error) return { ...row, openAfter: plan.openBefore, skipped: `the archive copy ${archived.error}` };
  // A copy already there is replaced only when the live note still holds every line it does.
  if (archived.text !== undefined && archived.text !== source.text && !archiveCovered(archived.text, source.text)) {
    return { ...row, openAfter: plan.openBefore, skipped: "an archive copy is already there with other mail" };
  }
  if (dryRun) return { ...row, wouldArchive: true };

  const visibility = source.visibility === "team" ? "team" : "private";
  if (archived.text !== source.text) {
    const put = await deps.write(store, scope, rules, overrides, {
      path: archivePath,
      content: source.text,
      visibility,
      ...(visibility === "team" ? { confirm_team_publish: true } : {}),
      ...(archived.etag ? { expected_etag: archived.etag } : {}),
      summary: "archived this note's mail history",
    });
    if (put.isError) return { ...row, openAfter: plan.openBefore, skipped: `the archive copy could not be written: ${refusalOf(put)}` };
    const back = await deps.read(store, scope, rules, overrides, archivePath);
    if (back.text !== source.text) return { ...row, openAfter: plan.openBefore, skipped: "the archive copy did not read back the same" };
  }
  const live = await deps.write(store, scope, rules, overrides, { path, content: plan.text, expected_etag: source.etag, summary: "archived closed mail, open threads carried over" });
  if (live.isError) {
    const said = live.content?.[0]?.text ?? "";
    return { ...row, openAfter: plan.openBefore, skipped: /^conflict/.test(said) ? "the note changed meanwhile: its copy is archived, run again to finish it" : `the live note could not be written: ${refusalOf(live)}` };
  }
  return { ...row, archived: true };
}

/** The longest a run waits for one note's work behind the response before it starts the next note. */
export const DRAIN_MS = 15_000;

/**
 * Each note's work behind the response (the bucket's backup copy of every write the object handed back, the audit and
 * activity records, the search projection) finished before the next note starts, instead of all of a run's notes at
 * once: what one note's saves hold in memory is let go before the next note is read. Every piece still goes to the
 * request's own `defer` (`waitUntil`) as before, so nothing is dropped and the response waits for none of it. The
 * object's meaning catch-up is one loop per request (`meaningBuildBehind`), started here before anything is held, and
 * never waited on: it is the object's work, not this isolate's. Answers `{ drain, release }`, or null where the store
 * has no `defer` (the work then ran inline already).
 */
function holdBehind(store) {
  const defer = typeof store?.defer === "function" ? store.defer : null;
  if (defer === null) return null;
  meaningBuildBehind(store);
  const behind = store.backupBehind && typeof store.backupBehind === "object" ? store.backupBehind : null;
  const behindDefer = behind && typeof behind.defer === "function" ? behind.defer : null;
  const pending = [];
  const keep = (handOn) => (work) => {
    const running = Promise.resolve(deferredWork(work));
    pending.push(running.then(() => {}, () => {}));
    return handOn(running);
  };
  store.defer = keep(defer);
  if (behindDefer !== null) behind.defer = keep(behindDefer);
  return {
    async drain() {
      const until = Date.now() + DRAIN_MS;
      while (pending.length > 0) {
        const left = until - Date.now();
        if (left <= 0) return;
        let timer;
        await Promise.race([Promise.all(pending.splice(0)), new Promise((resolve) => { timer = setTimeout(resolve, left); })]);
        clearTimeout(timer);
      }
    },
    release() {
      store.defer = defer;
      if (behindDefer !== null) behind.defer = behindDefer;
    },
  };
}

/** A listed note's counts: as the object answered them, or counted from its threads (an object not yet asked `counts`). */
const countsOf = (note) => note.counts ?? threadCounts(Array.isArray(note.threads) ? note.threads : []);

export async function toolMailArchive(store, scope, rules, overrides, args = {}, deps = DEFAULTS) {
  const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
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
    mine.set(note.path, { closed: countsOf(note).closed, bytes: Number.isFinite(note.bytes) ? note.bytes : 0 });
  }
  const withClosed = [...mine.keys()].filter((path) => mine.get(path).closed > 0).sort();
  const nothingToArchive = mine.size - withClosed.length;
  // Notes an earlier run this month left as they are, passed over unread while the listing says they have not changed.
  const skipsPath = skipsPathOf(root);
  const skipsRead = await deps.read(store, scope, rules, overrides, skipsPath);
  const skips = skipsRead.text === undefined ? new Map() : parseSkips(skipsRead.text);
  const stillLeft = (path) => skips.has(path) && fingerprintOf(skips.get(path)) === fingerprintOf(mine.get(path));
  const todo = withClosed.filter((path) => !stillLeft(path));
  const leftAsIs = withClosed.length - todo.length;

  if (status) {
    const answer = { served: true, status: true, root, toArchive: todo.length, closedLeft: todo.reduce((sum, path) => sum + mine.get(path).closed, 0), leftAsIs, nothingToArchive, openAsks, ...(truncated ? { truncated: true } : {}), ...(unreadable ? { unreadable } : {}) };
    const head = `${todo.length} mail note${todo.length === 1 ? "" : "s"} still hold closed threads (${answer.closedLeft} in all), ${leftAsIs} were left as they are (${skipsPath}), ${nothingToArchive} have none; open asks across the workspace's mail: ${openAsks}.`;
    return toolText(`${head}\n\n${JSON.stringify(answer, null, 2)}`);
  }

  const limit = given.limit ?? DEFAULT_LIMIT;
  const held = dryRun ? null : holdBehind(store);
  const notes = [];
  let archivedCount = 0;
  let bytes = 0;
  let largest = 0;
  let left = 0;
  let stopped = null;
  const newlyLeft = new Map();
  try {
    for (const path of todo) {
      // A dry run writes nothing and reads every note left. A run stops before a note once it archived `limit`, or
      // (having archived one) once its time is spent, or the note would take it past its share of mail or of memory.
      if (stopped === null && !dryRun) {
        const size = mine.get(path).bytes;
        if (archivedCount >= limit) stopped = "limit";
        else if (archivedCount > 0 && deps.clock() - started >= TIME_BUDGET_MS) stopped = "time";
        else if (archivedCount > 0 && memoryEstimate({ archived: archivedCount + 1, largest: Math.max(largest, size) }) > MEMORY_BUDGET) stopped = "memory";
        else if (archivedCount > 0 && bytes + size > BYTE_BUDGET) stopped = "size";
      }
      if (stopped !== null) {
        left += 1;
        continue;
      }
      const archivePath = `${root}${path}`;
      let row;
      try {
        row = await archiveOne(store, scope, rules, overrides, { path, archivePath, dryRun, now }, deps);
      } catch (error) {
        // A save path that failed outright (the control plane away, an object busy) ends the run here, with what it did
        // said; the note is as the next run finds it, which reads it again (an archive copy written is checked then).
        row = { path, archivePath, openBefore: 0, openAfter: 0, closedArchived: 0, skipped: `not finished: the save failed (${String(error?.name ?? "Error").slice(0, 40)}); run again to go on` };
        stopped = "error";
      }
      // This note's saves finish behind the response before the next note is read, so what they hold is let go first.
      if (held !== null) await held.drain();
      notes.push(row);
      bytes += mine.get(path).bytes;
      largest = Math.max(largest, mine.get(path).bytes);
      if (row.archived) archivedCount += 1;
      if (lastingSkip(row)) newlyLeft.set(path, { ...mine.get(path), why: row.skipped });
    }
  } finally {
    // The request's own `defer` back, whatever happened in the loop.
    held?.release();
  }

  // The notes left as they are, remembered for the next run: one private note, written only when the list changed.
  let remembered = false;
  const changed = [...newlyLeft].filter(([path, entry]) => !skips.has(path) || fingerprintOf(skips.get(path)) !== fingerprintOf(entry) || skips.get(path).why !== entry.why);
  if (!dryRun && changed.length > 0) {
    // Every line kept but those this run tried again: a note it archived is no longer left, one it left again is updated.
    const kept = new Map([...skips].filter(([path]) => !notes.some((row) => row.path === path)));
    for (const [path, entry] of newlyLeft) kept.set(path, entry);
    const put = await deps
      .write(store, scope, rules, overrides, { path: skipsPath, content: formatSkips(kept, root), visibility: "private", ...(skipsRead.etag ? { expected_etag: skipsRead.etag } : {}), summary: "mail notes the archive left as they are" })
      .catch(() => null);
    remembered = put !== null && put.isError !== true;
  }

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
  // `mb` is the run's own estimate of the memory it added at its peak (`memoryEstimate`), not a measure.
  const spent = { ms: Math.max(0, deps.clock() - started), kb: Math.round(bytes / 1024), mb: Math.round((memoryEstimate({ archived: archivedCount, largest }) / 1048576) * 10) / 10 };
  if (!dryRun) {
    await deps.record(store, "mail_archive", scope, [], { notes: totals.notes, open_before: totals.openBefore, open_after: totals.openAfter, closed_archived: totals.closedArchived, skipped: totals.skipped, left, team_visible: false }).catch(() => {});
  }
  const answer = {
    served: true, dryRun, root, notes, totals, openAsks: { before: openAsks, after: openAsksAfter }, nothingToArchive, spent,
    ...(leftAsIs ? { leftAsIs } : {}),
    ...(changed.length && !dryRun ? { remembered: remembered ? newlyLeft.size : 0 } : {}),
    ...(left ? { left, stopped } : stopped ? { stopped } : {}),
    ...(truncated ? { truncated: true } : {}),
    ...(unreadable ? { unreadable } : {}),
  };
  const head = dryRun
    ? `Dry run, nothing written: ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} would be archived to ${root}, ${totals.closedArchived} closed threads moved out, open asks ${totals.openBefore} before and ${totals.openAfter} after. Run it with args { dry_run: false } to archive.`
    : `Archived ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} to ${root}: ${totals.closedArchived} closed threads moved out, open asks ${totals.openBefore} before and ${totals.openAfter} after.`;
  const more = [
    ...(nothingToArchive ? [`${nothingToArchive} mail notes hold no closed threads (archived already, or nothing to move) and were not read.`] : []),
    ...(leftAsIs ? [`${leftAsIs} mail notes an earlier run left as they are were passed over unread (${skipsPath} says why).`] : []),
    ...(totals.skipped ? [`${totals.skipped} skipped (each says why below).`] : []),
    ...(left ? [`${left} mail notes are left for the next run (this one stopped at its ${stopped === "limit" ? "limit" : stopped === "time" ? "time" : stopped === "size" ? "share of mail" : stopped === "memory" ? "share of memory" : "first failure"}): call it again with the same args to go on.`] : []),
    ...(truncated ? ["More mail notes are left than one run reads: run it again, or name prefixes."] : []),
    ...(unreadable ? [`${unreadable} mail notes this connection may not open were left alone.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify(answer, null, 2)}`);
}
