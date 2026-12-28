/**
 * `convert_pages` (`manage` action `convert_pages`): the one pass that turns a workspace's pages into notes (SUPA-286,
 * `docs/decisions/app-and-console/pages.md`, "Pages become notes"). What a page's text becomes is `pageToNote`
 * (`packages/shared/src/pages/toNote.cjs`); this runs it over every `.page.md`, as the owner. For each page:
 *
 *   1. its text is copied, byte for byte, to `archive/pages/<same path>`, `team` only where the page reads `team` and
 *      `private` otherwise (a page held back to a group or a person is copied private: never wider), and read back;
 *      It is tied to the page by id, so whoever loses the note later loses it too (`workspaceStore/pageCopies.js`);
 *   2. the page is saved as a note's text, against the version read;
 *   3. it is moved to its note name in its own folder. The move is the ordinary one, so the note keeps its id, history,
 *      comments, shares and access, and the forwarding ledger sends the old link on. Nothing here writes a redirect: a
 *      reader is judged at the note, and an old link to one they may not read answers "not found", as if never there.
 *
 * The page keeps its old name until the last step, so a run that dies part way leaves a `.page.md` the next run finds
 * and finishes. A step that is refused puts the page's own text back. `undo` is the same in reverse, from the copy, and
 * leaves a note alone once somebody has edited it. A link rewritten because the note it names moved is not an edit
 * (`moves/followedLinks.js`): pages that link to each other have their links rewritten as each is renamed. Nothing is
 * ever deleted.
 *
 * Dry run is the default and writes nothing. A real run needs `CONTEXT_PAGE_CONVERSION = "on"`, unset in production until
 * the conversion's own gates have passed. Logs and activity carry counts, never a path or a word.
 */

import { noteVersions, supported as collaborationSupported } from "@context/collaboration";
import { pageToNote, notePathForPage } from "../../../../packages/shared/src/pages/toNote.cjs";
import { freeName } from "../../../../packages/shared/src/freeName.cjs";
import { recordChange } from "../activity/record.js";
import { readForwarding } from "../forwarding.js";
import { linkBook, withAreasFollowed, withoutLinkRepairs } from "../moves/followedLinks.js";
import { isPagePath } from "../pages.js";
import { contentChangedBesideDates } from "../notes/addedDates.js";
import { normalizePath } from "../notes/paths.js";
import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { clearExactVisibilityIfAbsent } from "../moves/objects.js";
import { archiveRoot, archiveRoots } from "../privacy/engine.js";
import { persistExactVisibility } from "../privacy/state.js";
import { projectIdIn } from "../projects/projectPaths.js";
import { namesOf } from "../search/shards/listing.js";
import { factJobs } from "../tree/facts.js";
import { toolMoveNote } from "./moves/note.js";
import { toolReadNote } from "./notes/read.js";
import { toolWriteNote } from "./notes/write.js";
import { toolError, toolText } from "./results.js";

const NOT_YOURS = "refused: only an owner of this workspace, from a connection with full access, can convert its pages. Nothing was changed.";
const SWITCHED_OFF = "refused: converting pages is not turned on here yet, so only a dry run works. Nothing was changed.";
/** Where the originals go, inside the workspace's own archive folder. */
export const COPIES = "pages";
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
/** Time one run spends before it stops starting pages, well inside a request's limits. */
export const TIME_BUDGET_MS = 20_000;
/** Copies one page may have: a second is made only for a page edited after its first copy. */
const MAX_COPIES = 20;

/** Whether this deployment may convert, not only count. */
export const pageConversionOn = (env) => String(env?.CONTEXT_PAGE_CONVERSION ?? "").trim().toLowerCase() === "on";

const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;
const firstLine = (result) => String(result?.content?.[0]?.text ?? "refused").split("\n")[0].slice(0, 200);
const sameWords = (a, b) => !contentChangedBesideDates(a, b);
/** Whether `now`, in the note at `at`, is `was` as saved at the page's name `from`, but for links that followed a move. */
function sameButForRepairs(run, was, now, from, at) {
  const words = withoutLinkRepairs(was, now, { from, at, book: run.book });
  return sameWords(was, words) || sameWords(withAreasFollowed(was, run.book), words);
}
const under = (path, folder) => path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);

function argsProblem(args) {
  const known = new Set(["dry_run", "paths", "limit", "undo"]);
  const unknown = Object.keys(args).filter((key) => !known.has(key));
  if (unknown.length) return `convert_pages takes dry_run, paths, limit and undo, not ${unknown.join(", ")}.`;
  for (const key of ["dry_run", "undo"]) if (args[key] !== undefined && typeof args[key] !== "boolean") return `${key} is true or false.`;
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_LIMIT)) return `limit is how many pages one run changes, 1 to ${MAX_LIMIT}.`;
  if (args.paths !== undefined) {
    if (!Array.isArray(args.paths) || args.paths.length === 0 || args.paths.length > MAX_LIMIT) return `paths is a list of 1 to ${MAX_LIMIT} pages.`;
    if (!args.paths.every((path) => typeof path === "string" && isPagePath(normalizePath(path) ?? ""))) return "each path is a page's own, ending in .page.md.";
  }
  return null;
}

/** Why a page is left for a person, or null: folders whose files are more than notes. */
function heldBack(path, website) {
  if (under(path, "tex")) return "it is in Tex's own folder";
  if (/(^|\/)templates\//i.test(path)) return "it is a template for new pages";
  if ([website, "website"].some((folder) => folder && under(path, folder))) return "it is part of the website, where a new name changes what is published";
  return null;
}

/** The note `path` opens for this owner, a moved one at its new path: `{path, text, etag, visibility}`, `{missing}` or `{error}`. */
async function open(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  const said = read.content?.[0]?.text ?? "";
  if (read.isError) return /^not found/.test(said) ? { missing: true } : { error: "it could not be read" };
  if (typeof read.opened?.text !== "string") return { error: "it could not be read" };
  if (read.opened.encrypted) return { error: "it is encrypted" };
  const etag = /^etag: (\S+)$/m.exec(said)?.[1];
  const visibility = /^visibility: (\S+)$/m.exec(said)?.[1];
  return etag && visibility ? { path: read.opened.path, text: read.opened.text, etag, visibility } : { error: "it could not be read" };
}

/** A page's own text saved over it, with none of the checks made of a page an agent writes. */
const savePage = (run, path, content, etag, summary) =>
  toolWriteNote(run.store, run.scope, run.rules, run.overrides, { path, content, expected_etag: etag, summary }, { pageAsWritten: true });

const copyName = (run, path, n) => `${run.copies}/${n === 1 ? path : path.replace(/\.page\.md$/i, `-${n}.page.md`)}`;

/** The copy of `path` that `matches`, or the first free copy name: `{path, was}`, `was` null when it is still to be made. */
async function copyOf(run, path, matches) {
  for (let n = 1; n <= MAX_COPIES; n += 1) {
    const name = copyName(run, path, n);
    const was = await run.open(name);
    if (was.missing || (was.path !== undefined && was.path !== name)) return { path: name, was: null };
    if (was.error) return { error: `its copy in the archive could not be used: ${was.error}` };
    if (matches(was.text)) return { path: name, was };
  }
  return { error: "it has too many copies in the archive" };
}

/**
 * A copy's words as they were put there. A link in it follows a move as any note's does, so the original is the oldest
 * version its history keeps that differs from it by such links alone.
 */
async function firstWords(run, copy) {
  const { store } = run;
  if (!collaborationSupported(store)) return copy.was.text;
  const history = await noteVersions(store, copy.path).catch(() => null);
  const first = history?.versions.findLast((version) => sameButForRepairs(run, version.text, copy.was.text, copy.path, copy.path));
  return first?.text ?? copy.was.text;
}

/** Keeps the original: a new copy with the page's own reach, or the one there, narrowed if the page has been. */
async function keepCopy(run, page, copy) {
  const { store, rules } = run;
  const team = page.visibility === "team";
  if (copy.was !== null) {
    if (!team && copy.was.visibility === "team") await persistExactVisibility(store, copy.path, "private", rules);
    return null;
  }
  // Narrowed before its words land, as every save is.
  if (!team) await persistExactVisibility(store, copy.path, "private", rules);
  const put = await store.put(copy.path, page.text, { onlyIf: { absent: true }, tier: team ? "team" : "private" });
  if (!put) {
    if (!team) await clearExactVisibilityIfAbsent(store, copy.path);
    return "its copy could not be made in the archive";
  }
  if (team) await persistExactVisibility(store, copy.path, "team", rules);
  await recordChange(store, "create_note", run.scope, [copy.path], { etag: put.etag, visibility: team ? "team" : "private", team_visible: team, content_bytes: new TextEncoder().encode(page.text).length });
  const back = await run.open(copy.path);
  return back.text === page.text ? null : "its copy did not read back the same";
}

/** Has the workspace's object close the original with its note from here on (`workspaceStore/pageCopies.js`). */
async function tieCopy({ store }, note, copy) {
  const reading = store.objectReading;
  if (reading?.home !== "object") return false;
  const answer = await reading.client.write.pageCopy({ note, copy: copy.path, actor: { role: store.actor.role } });
  return answer?.ok === true;
}

async function convertOne(run, path) {
  const left = (skipped) => ({ page: path, skipped });
  const held = heldBack(path, run.website);
  if (held) return left(held);
  const page = await run.open(path);
  if (page.missing || (page.path !== undefined && page.path !== path)) return left("not found");
  if (page.error) return left(page.error);
  // The copy would hold the id too, and a project has one note.
  if (projectIdIn(page.text) !== null) return left("it is a project's own note, and its copy would hold the same id");

  // A copy that is this page, or that this page was already made from by a run that stopped before the move.
  const halfDone = (text) => sameButForRepairs(run, pageToNote(text).text, page.text, path, path);
  const copy = await copyOf(run, path, (text) => text === page.text || sameWords(text, page.text) || halfDone(text));
  if (copy.error) return left(copy.error);
  const original = copy.was?.text ?? page.text;
  const note = pageToNote(original);
  const plain = notePathForPage(path);
  const target = freeName(plain, run.taken);
  const row = { page: path, note: target, copy: copy.path, visibility: page.visibility, blocks: note.converted.length, kept: note.kept.length, ...(target !== plain ? { renamed: true } : {}) };
  if (run.dryRun) {
    run.taken.add(target);
    return { ...row, would: true };
  }

  const uncopied = await keepCopy(run, page, copy);
  if (uncopied) return left(uncopied);
  if (!(await tieCopy(run, path, copy))) {
    // An untied copy cannot follow its page's later narrowing, so a refused tie must not leave it wider than the
    // page's old reach: keep it private until a later run ties it.
    if (copy.was === null ? page.visibility === "team" : copy.was.visibility === "team") {
      await persistExactVisibility(run.store, copy.path, "private", run.rules);
    }
    return left("its original could not be tied to it, so it would not become private with the note: run again to finish it");
  }
  let etag = page.etag;
  if (!sameButForRepairs(run, note.text, page.text, path, path)) {
    const saved = await savePage(run, path, note.text, etag, "turned this page into a note");
    if (saved.isError) return left(`it was left as it is: ${firstLine(saved)}`);
    const now = await run.open(path);
    if (!now.etag || now.path !== path) return left("it changed meanwhile: run again to finish it");
    etag = now.etag;
  }
  const moved = await toolMoveNote(run.store, run.scope, run.rules, run.overrides, path, target, etag);
  if (moved.isError) {
    const back = await savePage(run, path, original, etag, "put this page back as it was");
    return left(`${back.isError ? "it kept its name and its original is in the archive" : "it was put back as it was"}: ${firstLine(moved)}`);
  }
  run.taken.add(target);
  return { ...row, done: true };
}

async function undoOne(run, path) {
  const left = (skipped) => ({ page: path, skipped });
  // The note the old link opens now, or the page itself where an undo stopped before putting its words back.
  const note = await run.open(path);
  if (note.missing) return left("not found");
  if (note.error) return left(note.error);
  let unconverted = false;
  const copyBy = (same) => copyOf(run, path, (text) => {
    if (note.path === path && same(text)) unconverted = true;
    return unconverted || same(pageToNote(text).text);
  });
  // The copy it was made from word for word, before one that differs by links that followed a move.
  let copy = await copyBy((was) => sameWords(was, note.text));
  if (!copy.error && copy.was === null) copy = await copyBy((was) => sameButForRepairs(run, was, note.text, path, note.path));
  if (unconverted) return left("it is a page already");
  if (copy.error) return left(copy.error);
  if (copy.was === null) return left("the note was edited since, so it was left as it is; the original is in the archive");
  const row = { page: path, note: note.path, copy: copy.path };
  if (run.dryRun) return { ...row, would: true };
  let etag = note.etag;
  if (note.path !== path) {
    const moved = await toolMoveNote(run.store, run.scope, run.rules, run.overrides, note.path, path, etag);
    if (moved.isError) return left(`it was left as a note: ${firstLine(moved)}`);
    etag = (await run.open(path)).etag;
  }
  const saved = etag ? await savePage(run, path, await firstWords(run, copy), etag, "put this page back as it was") : null;
  if (saved === null || saved.isError) return left("it has its old name back but not yet its words: run undo again to finish it");
  return { ...row, done: true };
}

export async function toolConvertPages(store, scope, rules, overrides, args = {}) {
  const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const problem = argsProblem(given);
  if (problem) return toolError(problem);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  const dryRun = given.dry_run !== false;
  const undo = given.undo === true;
  if (!dryRun && !pageConversionOn(store.env)) return toolError(SWITCHED_OFF);

  const jobs = (await factJobs(store).catch(() => null))?.jobs ?? {};
  const archive = jobs.archive ?? archiveRoot(rules) ?? null;
  if (!archive) return toolError("Not run: this workspace has no archive folder to keep the originals in. Make one, then try again.");
  const archives = [...new Set([archive, "archive", ...archiveRoots(rules)])];
  const copies = `${archive}/${COPIES}`;

  const keys = (await listVisibleNoteKeys(namesOf(store), scope, rules, overrides, "")).map(({ key }) => key);
  const pages = keys.filter((key) => isPagePath(key));
  const archived = pages.filter((path) => archives.some((folder) => under(path, folder)));
  // Names are compared without case, as the tree does.
  const lower = new Set(keys.map((key) => key.toLowerCase()));
  const taken = { has: (name) => lower.has(name.toLowerCase()), add: (name) => lower.add(name.toLowerCase()) };
  const book = linkBook(keys, await readForwarding(store), archives);
  const run = { store, scope, rules, overrides, dryRun, taken, copies, book, website: jobs.website ?? null, open: (path) => open(store, scope, rules, overrides, path) };

  const named = given.paths ? [...new Set(given.paths.map((path) => normalizePath(path)))] : null;
  // Undo finds what was converted by its copies, which keep the page's own path. A second copy's own name opens nothing.
  const found = undo ? archived.filter((path) => under(path, copies)).map((path) => path.slice(copies.length + 1)) : pages.filter((path) => !archived.includes(path));
  const todo = (named ?? found).slice().sort();

  const limit = given.limit ?? DEFAULT_LIMIT;
  const started = Date.now();
  const rows = [];
  let changed = 0;
  let left = 0;
  let failed = false;
  for (const path of todo) {
    if (failed || (!dryRun && changed >= limit) || (rows.length > 0 && Date.now() - started >= TIME_BUDGET_MS)) {
      left += 1;
      continue;
    }
    if (archives.some((folder) => under(path, folder))) {
      rows.push({ page: path, skipped: "it is in the archive, and stays as it is" });
      continue;
    }
    let row;
    try {
      row = await (undo ? undoOne : convertOne)(run, path);
    } catch (error) {
      // The storage or control plane failed outright: the run ends here, and the next one finishes this page.
      row = { page: path, skipped: `not finished (${String(error?.name ?? "Error").slice(0, 40)}): run again to go on` };
      failed = true;
    }
    // Undo over every copy passes what needs nothing without a line for each.
    if (undo && named === null && /^(not found|it is a page already)$/.test(row.skipped ?? "")) continue;
    rows.push(row);
    if (row.done) changed += 1;
  }

  const ready = rows.filter((row) => row.would || row.done).length;
  const totals = { pages: ready, skipped: rows.length - ready, left, renamed: rows.filter((row) => row.renamed).length };
  if (!dryRun) {
    await recordChange(store, "convert_pages", scope, [], { ...totals, undo, team_visible: false }).catch(() => {});
    console.log(JSON.stringify({ event: "convert_pages", workspace: store.actor?.workspaceId ?? null, undo, ...totals }));
  }
  const count = `${ready} page${ready === 1 ? "" : "s"}`;
  const head = dryRun
    ? `Dry run, nothing written: ${count} would be ${undo ? "put back" : "turned into notes"}. Run it with args { dry_run: false${undo ? ", undo: true" : ""} } to do it.`
    : `${undo ? "Put back" : "Turned into notes:"} ${count}.`;
  const more = [
    ...(totals.skipped ? [`${totals.skipped} left as they are (each says why below).`] : []),
    ...(left ? [`${left} not reached: call it again with the same args to go on.`] : []),
    ...(!undo && named === null && archived.length ? [`${archived.length} already in the archive stay pages.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify({ dryRun, undo, totals, rows }, null, 2)}`);
}
