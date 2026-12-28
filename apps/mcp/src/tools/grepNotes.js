/**
 * `search` with `glob` or `grep` (Dev, 2026-12-13: "we need a version of all these core tools"): the two ways a coding
 * agent finds things in a folder of files, over a workspace's notes.
 *
 * - `glob`: every note path the pattern matches (`projects/**\/status.md`, `*.md`), with sizes. Paths only, so no
 *   note is read.
 * - `grep`: every line, in every note this caller may read, that holds a string or matches a regex, with its line
 *   number, so `fetch` with `lines` opens it there. Exhaustive where ranked search is not: nothing is left out for
 *   ranking, and a note is read whole, past the opening the search index keeps.
 *
 * Both work in one workspace: this one, or the one `context` names. Both list through the same `listVisibleNoteKeys`
 * as `list_notes`, so a note this caller may not see is never listed, read, counted or quoted, and both leave the
 * archive out unless the prefix or glob names it, as search does. Grep runs in the workspace's object where its notes
 * live there, over the whole workspace in one call (projects/grep-in-object in @supa); elsewhere it reads each note
 * through the search budget (`searchSubrequestBudget`), at most `GREP_NOTES_PER_CALL` notes a call. Either says where
 * to go on from (`cursor`, the last path read). Lines are matched by ripgrep's engine (`search/grepEngine.js`).
 *
 * In a group chat (`markPrivate`), a private note's path carries `(private note)`, as a search hit does
 * (`search.js` `PRIVATE_HIT_LABEL`), so the chat's Tex keeps it out of the group unless its asker names it.
 */

/** The path as shown: marked when a group chat reads a private note. */
function shownPath(key, rules, overrides, markPrivate, shown = key) {
  return markPrivate && effectiveVisibility(key, rules, overrides) === "private" ? `${shown}\n    (${PRIVATE_HIT_LABEL})` : shown;
}

import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { normalizePath } from "../notes/paths.js";
import { isNotePath, isTextFilePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../encryption.js";
import { isArchived } from "../search/priors.js";
import { namesOf } from "../search/shards/listing.js";
import { mapInBatches } from "../notes/storage.js";
import { createSearchBudget } from "../search/maintain.js";
import { BUDGET_EXHAUSTED, budgetedStore } from "../search/budget.js";
import { SEARCH_SUBREQUEST_BUDGET } from "../search/visible.js";
import { compileGlob, compileGrep, matchingLines } from "../search/grep.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { toolError, toolText } from "./results.js";
import { PRIVATE_HIT_LABEL } from "./search.js";
import { isCodeResult, markedSearch, UNTRUSTED_LINE } from "../privacy/strangerNotes.js";

/** Most notes one grep call reads. */
export const GREP_NOTES_PER_CALL = 250;
/** Matching lines one grep call returns, by default and at most. */
export const GREP_LINES_DEFAULT = 100;
export const GREP_LINES_MAX = 500;
/** Paths one glob call returns, by default and at most. */
export const GLOB_PATHS_DEFAULT = 200;
export const GLOB_PATHS_MAX = 1_000;
/** Notes read at once. */
const READ_CONCURRENCY = 16;
/** Store calls kept back from the budget for whatever the call still has to do. */
const BUDGET_RESERVE = 2;

function limitOf(value, fallback, max) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

function cursorOf(value) {
  if (value === undefined) return 0;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * The visible paths `prefix` and `glob` select, sorted, archive left out unless asked for.
 *
 * @returns {Promise<{keys: {key: string, size?: number}[]} | {error: string}>}
 */
async function selectedKeys(store, scope, rules, overrides, { prefix: prefixArg, glob, listed }) {
  const prefix = prefixArg ? normalizePath(String(prefixArg).replace(/\/+$/, "")) : "";
  if (prefixArg && !prefix) return { error: "invalid prefix: pass a folder path, like projects/, or leave prefix out" };
  let test = null;
  let base = prefix;
  if (glob !== undefined) {
    const compiled = compileGlob(glob);
    if (compiled.error) return { error: compiled.error };
    test = compiled.test;
    // The glob's own fixed folders narrow the listing, where they sit inside the prefix (or there is none).
    if (compiled.base && (!prefix || compiled.base === prefix || compiled.base.startsWith(`${prefix}/`))) base = compiled.base;
    else if (compiled.base && prefix && !prefix.startsWith(`${compiled.base}/`) && prefix !== compiled.base) return { keys: [] };
  }
  const askedArchive = isArchived(`${base || ""}/x`) || isArchived(base);
  // Names from the tree, as `list_notes` lists them: `search_notes` is not a tree-listing tool in `dispatch.js`, so the
  // store it is handed lists the bucket, which in a keyed workspace holds notes by id, not by name.
  const visible = await listVisibleNoteKeys(namesOf(store), scope, rules, overrides, base, listed);
  const keys = visible
    .filter(({ key }) => (askedArchive || !isArchived(key)) && (test === null || test(key)))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { keys };
}

/** `search` with `glob`: the note paths a pattern matches. */
export async function toolGlobNotes(store, scope, rules, overrides, args = {}, { markPrivate = false } = {}) {
  const cursor = cursorOf(args.cursor);
  if (cursor === null) return toolError("cursor is the number the last answer gave: pass it as it was, or leave it out");
  const limit = limitOf(args.limit, GLOB_PATHS_DEFAULT, GLOB_PATHS_MAX);
  const selected = await selectedKeys(store, scope, rules, overrides, { prefix: args.prefix, glob: args.glob, listed: isTextFilePath });
  if (selected.error) return toolError(selected.error);
  const { keys } = selected;
  if (keys.length === 0) return toolText(`(no notes match ${JSON.stringify(args.glob)})\n\nA glob with no / matches a note's name in any folder (status.md, *.md); one with a / matches the whole path from the top (projects/**/status.md). The archive is left out unless the glob or prefix starts with it.`);
  const page = keys.slice(cursor, cursor + limit);
  const next = cursor + page.length;
  let out = `${keys.length} note${keys.length === 1 ? "" : "s"} match ${JSON.stringify(args.glob)}${page.length < keys.length ? `, ${cursor + 1} to ${next} shown` : ""}\n\n`;
  out += page.map(({ key, size }) => shownPath(key, rules, overrides, markPrivate, Number.isFinite(size) ? `${key} (${size} bytes)` : key)).join("\n");
  if (next < keys.length) out += `\n\n[more: call search again with the same query and args, and cursor: ${next}]`;
  return toolText(out);
}

/** A grep cursor: the last path the previous call read, or a number from before paths (read from the start then). */
function grepCursorOf(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "number" || /^\d+$/.test(String(value))) return "";
  const text = String(value);
  return text.length <= 1024 ? text : null;
}

function grepAnswer({ what, notes, scanned, encrypted, remaining, cursor, rules, overrides, markPrivate }) {
  const lines = notes.reduce((sum, one) => sum + one.found.length, 0);
  let out = notes.length
    ? `${lines} matching line${lines === 1 ? "" : "s"} for ${what} in ${notes.length} note${notes.length === 1 ? "" : "s"} (${scanned})\n\n` +
      notes.map(({ path, found }) => `${shownPath(path, rules, overrides, markPrivate)}\n${found.map(({ line, text }) => `  ${line}: ${text}`).join("\n")}`).join("\n\n")
    : cursor
      ? // A partial look must never read like a final no (Urkel, SUPA-213): agents grep to prove a thing is not written down.
        `(no lines match ${what} yet; ${scanned}, ${remaining === null ? "with more to search" : `${remaining} not read`}, so this is not a final answer)`
      : `(no lines match ${what}; ${scanned})`;
  if (encrypted > 0) out += `\n\n[${encrypted} encrypted note${encrypted === 1 ? " was" : "s were"} not searched]`;
  if (cursor) {
    out += `\n\n[more: ${remaining === null ? "there are notes past this one still to search" : `${remaining} note${remaining === 1 ? "" : "s"} not read yet`}; call search again with the same query and args, and cursor: ${JSON.stringify(cursor)}]`;
  } else if (notes.length === 0) {
    out += "\n\nGrep matches the exact text (case ignored unless case: true), not its meaning: search without grep for that. The archive is left out unless prefix or files starts with it.";
  }
  // Lines out of a saved code result are a stranger's words, whichever store found them (`privacy/strangerNotes.js`).
  const stranger = notes.some(({ path, untrusted }) => untrusted === true || isCodeResult(path));
  return markedSearch(toolText(stranger ? `${UNTRUSTED_LINE}\n\n${out}` : out), stranger);
}

/**
 * `search` with `grep`: every line that holds the pattern, in every note this caller may read. Answered by the
 * workspace's object where its notes live there (`store.objectGrep`, `workspaceStore/grepHere.js`), which reads the
 * whole workspace in one call; else read here through the search budget, `GREP_NOTES_PER_CALL` notes a call. Both
 * answer the same cursor, the last path read, so a call can go on from either.
 */
export async function toolGrepNotes(store, scope, rules, overrides, args = {}, { markPrivate = false } = {}) {
  const regex = args.regex === true;
  const caseSensitive = args.case === true;
  const cursor = grepCursorOf(args.cursor);
  if (cursor === null) return toolError("cursor is the text the last answer gave: pass it as it was, or leave it out");
  const limit = limitOf(args.limit, GREP_LINES_DEFAULT, GREP_LINES_MAX);
  const prefixArg = args.prefix === undefined || args.prefix === null ? "" : String(args.prefix);
  const prefix = prefixArg ? normalizePath(prefixArg.replace(/\/+$/, "")) : "";
  if (prefixArg && !prefix) return toolError("invalid prefix: pass a folder path, like projects/, or leave prefix out");
  const what = `${regex ? "/" : "\""}${args.grep}${regex ? "/" : "\""}`;

  if (typeof store.objectGrep === "function") {
    const files = typeof args.files === "string" && args.files !== "" ? args.files : undefined;
    const answer = await store.objectGrep({ pattern: args.grep, regex, caseSensitive, folder: prefix, files, cursor: cursor || undefined, limit });
    if (answer?.error) return toolError(answer.error === "invalid pattern" ? "grep needs a pattern in query, at most 300 characters" : answer.error);
    if (answer && Array.isArray(answer.notes)) {
      // Each path checked again here with this session's own scope and names, as the other reads do (Torvalds's review
      // of #1796): a seat run's names are empty, so a note shared only with a group never comes back.
      // Only for a seat run: its names are empty, while an ordinary member's groups are added by the object, not held
      // on the session, so filtering everyone by the session's names would hide group notes they may read.
      const seat = store.objectReading?.seatRun === true;
      const notes = seat ? answer.notes.filter((one) => typeof one?.path === "string" && canSee(one.path, scope, rules, overrides, new Set())) : answer.notes;
      const shared = { what, notes, encrypted: answer.encrypted ?? 0, cursor: answer.cursor, rules, overrides, markPrivate };
      // Answered from its index (`workspaceStore/grepIndex.js`), which reads only the notes that can match: there is no count of the rest.
      if (answer.indexed === true) return grepAnswer({ ...shared, scanned: `searched every note${prefix || files ? " asked for" : ""}${cursor ? " from the cursor" : ""}${answer.cursor ? " up to the cursor below" : ""}`, remaining: null });
      const left = (Number.isFinite(answer.total) ? answer.total : 0) - (Number.isFinite(answer.before) ? answer.before : 0);
      const scanned = `read ${answer.read} of ${left} note${left === 1 ? "" : "s"}${cursor ? " from the cursor" : ""}`;
      return grepAnswer({ ...shared, scanned, remaining: left - answer.read });
    }
  }

  const matcher = compileGrep(args.grep, { regex, caseSensitive });
  if (matcher.error) return toolError(matcher.error);
  try {
    const selected = await selectedKeys(store, scope, rules, overrides, { prefix: args.prefix, glob: args.files, listed: isNotePath });
    if (selected.error) return toolError(selected.error);
    const all = selected.keys;
    const keys = cursor ? all.filter(({ key }) => key > cursor) : all;

    const budget = createSearchBudget(store.searchSubrequestBudget ?? SEARCH_SUBREQUEST_BUDGET);
    const reader = budgetedStore(namesOf(store), budget, BUDGET_RESERVE);
    const notes = [];
    let lines = 0;
    let at = 0;
    let encrypted = 0;
    let stoppedOnBudget = false;
    while (at < keys.length && lines < limit && at < GREP_NOTES_PER_CALL && !stoppedOnBudget) {
      const batch = keys.slice(at, Math.min(keys.length, at + READ_CONCURRENCY, GREP_NOTES_PER_CALL));
      const texts = await mapInBatches(batch, READ_CONCURRENCY, async ({ key }) => {
        try {
          const obj = await reader.get(key);
          return obj ? { key, text: await obj.text() } : { key, text: null };
        } catch (error) {
          if (error?.[BUDGET_EXHAUSTED]) return { key, refused: true };
          throw error;
        }
      });
      for (const one of texts) {
        if (one.refused) {
          stoppedOnBudget = true;
          break;
        }
        at += 1;
        if (one.text === null) continue;
        // An encrypted note's body is never matched or quoted (`docs/decisions/encryption.md`, "What search does").
        if (isEncryptedNote(one.text)) {
          encrypted += 1;
          continue;
        }
        // A note is never split across calls: the cursor moves past it, so the one that reaches the limit gives every
        // matching line it holds (up to the hard cap), not only the ones that fit.
        const found = matchingLines(one.text, matcher, GREP_LINES_MAX);
        if (found.length === 0) continue;
        notes.push({ path: one.key, found, ...(isCodeResult(one.key, one.text) ? { untrusted: true } : {}) });
        lines += found.length;
        if (lines >= limit) break;
      }
    }
    const scanned = `read ${at} of ${keys.length} note${keys.length === 1 ? "" : "s"}${cursor ? " from the cursor" : ""}`;
    if (at === 0 && keys.length > 0) return toolError("grep could not read any note this call: try again in a moment");
    const next = at < keys.length ? keys[at - 1].key : null;
    return grepAnswer({ what, notes, scanned, encrypted, remaining: keys.length - at, cursor: next, rules, overrides, markPrivate });
  } finally {
    matcher.release();
  }
}
