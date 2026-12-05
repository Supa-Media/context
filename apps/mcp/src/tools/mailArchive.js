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
 * Only a workspace owner, from a connection with full access, as a person's own grant (never a group chat's).
 */

import { recordChange } from "../activity/record.js";
import { ARCHIVE_ROOT, archiveCovered, archiveRootFor, isAgentMailNote, planArchive } from "../mail/archive.js";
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
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/** The caller owns the context the call reached, as a person's own grant at the private tier. */
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;

function argsProblem(args) {
  const known = new Set(["dry_run", "prefixes", "root", "limit"]);
  const unknown = Object.keys(args).filter((key) => !known.has(key));
  if (unknown.length) return `mail_archive takes dry_run, prefixes, root and limit, not ${unknown.join(", ")}.`;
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
  const archived = await deps.read(store, scope, rules, overrides, archivePath);
  if (plan.skip) return { ...row, skipped: archived.text !== undefined ? "already archived" : plan.skip };
  if (plan.mismatch) return { ...row, openAfter: plan.openBefore, skipped: `left as it is: ${plan.mismatch}` };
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

export async function toolMailArchive(store, scope, rules, overrides, args = {}, deps = DEFAULTS) {
  const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const problem = argsProblem(given);
  if (problem) return toolError(problem);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  const dryRun = given.dry_run !== false;
  const now = deps.now();
  const root = given.root ?? archiveRootFor(now);
  const listed = (await store?.objectMail?.threads?.(given.prefixes ?? null, { all: true })) ?? null;
  if (listed === null) return toolError("Not run: this workspace's notes have not moved into its workspace object yet, or it could not be read just now. Nothing was changed.");

  const paths = [...new Set(listed.notes.map((note) => note.path).filter((path) => isAgentMailNote(path) && !path.startsWith("tex/")))].sort();
  const unreadable = listed.notes.filter((note) => note.path === null).length;
  const limit = given.limit ?? DEFAULT_LIMIT;
  const notes = [];
  let left = 0;
  for (const path of paths) {
    // A dry run writes nothing and reads every note; a run stops once it archived `limit` notes.
    if (!dryRun && notes.filter((note) => note.archived).length >= limit) {
      left += 1;
      continue;
    }
    notes.push(await archiveOne(store, scope, rules, overrides, { path, archivePath: `${root}${path}`, dryRun, now }, deps));
  }

  const done = notes.filter((note) => (dryRun ? note.wouldArchive : note.archived));
  const totals = {
    notes: done.length,
    openBefore: notes.reduce((sum, note) => sum + note.openBefore, 0),
    openAfter: notes.reduce((sum, note) => sum + note.openAfter, 0),
    closedArchived: done.reduce((sum, note) => sum + note.closedArchived, 0),
    skipped: notes.length - done.length,
  };
  if (!dryRun) {
    await deps.record(store, "mail_archive", scope, [], { notes: totals.notes, open_before: totals.openBefore, open_after: totals.openAfter, closed_archived: totals.closedArchived, skipped: totals.skipped, team_visible: false }).catch(() => {});
  }
  const answer = { served: true, dryRun, root, notes, totals, ...(left ? { left } : {}), ...(listed.truncated ? { truncated: true } : {}), ...(unreadable ? { unreadable } : {}) };
  const head = dryRun
    ? `Dry run, nothing written: ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} would be archived to ${root}, ${totals.closedArchived} closed threads moved out, open asks ${totals.openBefore} before and ${totals.openAfter} after. Run it with args { dry_run: false } to archive.`
    : `Archived ${totals.notes} mail note${totals.notes === 1 ? "" : "s"} to ${root}: ${totals.closedArchived} closed threads moved out, open asks ${totals.openBefore} before and ${totals.openAfter} after.`;
  const more = [
    ...(totals.skipped ? [`${totals.skipped} skipped (each says why below).`] : []),
    ...(left ? [`${left} mail notes are left for the next run: call it again with the same args to go on.`] : []),
    ...(listed.truncated ? ["More mail notes are left than one run reads: run it again, or name prefixes."] : []),
    ...(unreadable ? [`${unreadable} mail notes this connection may not open were left alone.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify(answer, null, 2)}`);
}
