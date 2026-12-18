/**
 * Date properties on every note (Sayo via Billy t_8iuz, Steve Jobs t_t5rr, 2026-12-09): where the deployment's
 * `CONTEXT_NOTE_DATES` covers the workspace, a note that has no `created` or no `modified` key gets one, written by
 * Context on the save, not by the agent. Off by default; with it off, a note's missing key is never added
 * (`dateProperties.js`, Dev2, 2026-11-10). `docs/decisions/app-and-console/date-properties.md` says the rest.
 *
 * Pure text in, text out, like `dateProperties.js`: the callers (`dateStamp.js`) decide when, and with which clocks.
 *
 * The rules:
 *  - Only a plain note (`name.md`): not a page, a site layout or any other `name.kind.md`, not the root `activity.md`,
 *    not an encrypted note, and not an empty one. Tex's own folder is left out by the caller (`stampsPath`).
 *  - A key of either role, in any of its usual spellings, counts: a note with `date created` gets no `created`.
 *  - The keys go at the end of the front matter, or in a new front matter block when the note has none.
 *  - A rewrite that dropped the keys (an agent rewriting the whole note) gets the values it had back: `created` always,
 *    `modified` while nothing but the date lines changed. So dropping them is never a content change.
 *  - `created` with no known first save is left out until one is known, never guessed.
 */

import { isEncryptedNote } from "../encryption/format.js";
import { dateKeysOf, formatDate, roleOfKey, styleNamed, styleOf } from "./dateProperties.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

const NAME = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

/**
 * Whether `CONTEXT_NOTE_DATES` in `env` covers `session`'s workspace: `on` for every workspace, or a list of
 * workspace names (`@supa,@alice`) to try it on those first. Anything else, unset included, is off.
 */
export function noteDatesOn(env, session) {
  const value = typeof env?.CONTEXT_NOTE_DATES === "string" ? env.CONTEXT_NOTE_DATES.trim().toLowerCase() : "";
  if (value === "") return false;
  if (value === "on") return true;
  const slug = typeof session?.workspaceSlug === "string" ? session.workspaceSlug.toLowerCase() : null;
  if (slug === null) return false;
  return value
    .split(",")
    .map((name) => NAME.exec(name.trim())?.[1] ?? null)
    .includes(slug);
}

/** The workspace's change log, written by Context alone and read line by line: never given front matter. */
const LEFT_ALONE = new Set(["activity.md"]);

/** Whether a note at `path` is one Context adds date keys to: a plain `name.md`, never `name.page.md` and the like. */
export function addsDatesAt(path) {
  if (typeof path !== "string" || !isNotePath(path) || LEFT_ALONE.has(path.toLowerCase())) return false;
  const name = path.slice(path.lastIndexOf("/") + 1);
  // `name.page.md`, `name.html.md` and every other `name.kind.md` is read by its kind's own rules.
  return !/\.[a-z]+\.[^.]+$/i.test(name);
}

const FRONT = /^(\uFEFF?)---(\r?\n)([\s\S]*?)(\r?\n)?---[ \t]*(\r?\n|$)/;
const KEY_LINE = /^([^:#\s][^:]*?)\s*:/;

/** The note with every top-level date key's whole line taken out, and a front matter left empty taken out too. */
function withoutDateLines(text) {
  const match = FRONT.exec(text);
  if (!match) return text;
  const kept = match[3].split(/\r?\n/).filter((line) => {
    const key = KEY_LINE.exec(line);
    return !key || dateKeysOf(`---\n${line}\n---\n`).length === 0;
  });
  const rest = text.slice(match[0].length);
  if (kept.every((line) => line.trim() === "")) return match[1] + rest;
  return `${match[1]}---\n${kept.join("\n")}\n---\n${rest}`;
}

/** Whether `next` changed anything but date lines since `previous`: adding or dropping a date key is not content. */
export function contentChangedBesideDates(previous, next) {
  if (typeof previous !== "string") return true;
  return withoutDateLines(previous) !== withoutDateLines(next);
}

/** Whether `text` at `path` lacks a key Context would add. */
export function missingDateKeys(path, text) {
  if (!addsDatesAt(path) || typeof text !== "string" || text.trim() === "" || isEncryptedNote(text)) return false;
  const roles = new Set(dateKeysOf(text).map((key) => key.role));
  return !roles.has("created") || !roles.has("modified");
}

/** The first non-empty value of `role` in `text`, as written, or null. */
export function valueOf(text, role) {
  return dateKeysOf(text).find((key) => key.role === role && !key.empty)?.value ?? null;
}

/**
 * `text` with a `created` and a `modified` key added where it has none. Returns `text` itself when there is nothing
 * to add.
 *
 * @param {string} path the note's path
 * @param {string} text the note as it is about to be (or was just) saved, its existing date keys already stamped
 * @param {{previous: string|null, modifiedAt: number, createdAt: number|null, createdValue?: string|null, timeZone?: string|null, workspaceStyle?: string|null}} when
 */
export function addDateKeys(path, text, { previous = null, modifiedAt, createdAt = null, createdValue = null, timeZone = null, workspaceStyle = null } = {}) {
  if (!missingDateKeys(path, text)) return text;
  const keys = dateKeysOf(text);
  const roles = new Set(keys.map((key) => key.role));
  // The note's own format: its date values now, else the ones the rewrite dropped, else the workspace's.
  const styled = (source) => dateKeysOf(source).map((key) => (key.empty ? null : styleOf(key.value))).find(Boolean) ?? null;
  const own = styled(text) ?? (typeof previous === "string" ? styled(previous) : null);
  const style = own ?? styleNamed(workspaceStyle);
  const added = [];
  if (!roles.has("created")) {
    // `createdValue`: a date as the note already writes it, copied as written (the backfill's fallback, `dateStamp.js`).
    const kept = typeof previous === "string" ? valueOf(previous, "created") : typeof createdValue === "string" ? createdValue : null;
    if (kept !== null) added.push(["created", kept]);
    else if (Number.isFinite(createdAt)) added.push(["created", formatDate(createdAt, timeZone, style)]);
  }
  if (!roles.has("modified")) {
    const kept = typeof previous === "string" && !contentChangedBesideDates(previous, text) ? valueOf(previous, "modified") : null;
    if (kept !== null) added.push(["modified", kept]);
    else if (Number.isFinite(modifiedAt)) added.push(["modified", formatDate(modifiedAt, timeZone, style)]);
  }
  if (added.length === 0) return text;
  const match = FRONT.exec(text);
  if (match) {
    const end = match[2];
    const body = match[3];
    const lines = added.map(([key, value]) => `${key}: ${value}`).join(end);
    const head = `${match[1]}---${end}${body === "" ? "" : body + end}${lines}${end}---`;
    return head + match[5] + text.slice(match[0].length);
  }
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const end = /\r\n/.test(text) ? "\r\n" : "\n";
  return `${bom}---${end}${added.map(([key, value]) => `${key}: ${value}`).join(end)}${end}---${end}${text.slice(bom.length)}`;
}

/** An ISO 8601 instant for a header line, or null. */
const instant = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/**
 * `read_note`'s `created:` and `modified:` header lines (Tex Worker, t_l1kn: Tex's `newerNote` setting reads them), or
 * "" where `CONTEXT_NOTE_DATES` does not cover the workspace or the object does not answer. ISO 8601 in UTC, so Tex
 * compares them without parsing a format. `created` is the note's own `created` value where it reads as a date (the
 * backfill took it from version history) and is earlier than the row's first-save clock; `modified` is the note's own
 * `modified` value where it reads as a date, else its last save.
 * Never fails a read.
 */
export async function dateHeaderLines(store, path, text, known = null) {
  if (store?.addDates !== true) return "";
  // `known`: the clocks the object sent beside the note's text (`tools/notes/read.js`), so nothing is asked again.
  let dates = known;
  if (dates === null) {
    if (typeof store.objectFacts !== "function") return "";
    try {
      dates = (await store.objectFacts({ ask: "dates", path, clocksOnly: true }))?.dates ?? null;
    } catch {
      return "";
    }
  }
  if (!dates || typeof dates !== "object") return "";
  const own = (role) => (typeof text === "string" ? Date.parse(valueOf(text, role) ?? "") : NaN);
  const written = own("created");
  const row = Number.isFinite(dates.created) ? dates.created : null;
  const created = instant(Number.isFinite(written) && (row === null || written < row) ? written : row);
  // The note's own `modified` moves on every content save and on nothing else; the row's clock also moves when Context
  // writes the dates themselves (the backfill rewrote every note it filled), so it is only the fallback.
  const changed = own("modified");
  const modified = instant(Number.isFinite(changed) ? changed : Number.isFinite(dates.saved) ? dates.saved : null);
  return `${created === null ? "" : `\ncreated: ${created}`}${modified === null ? "" : `\nmodified: ${modified}`}`;
}

/** Whether `text`'s own created and modified values both read as dates and created is the later. */
export function createdAfterModified(text) {
  const created = Date.parse(valueOf(text, "created") ?? "");
  const modified = Date.parse(valueOf(text, "modified") ?? "");
  return Number.isFinite(created) && Number.isFinite(modified) && created > modified;
}

/**
 * `text` with its created value replaced by its modified value, as written, where created was the later (the first
 * @supa backfill, 2026-12-09, could write "created today" on a note last changed months ago). Else `text` itself.
 * Only a plain note; one line edit inside the front matter.
 */
export function createdNotAfterModified(path, text) {
  if (!addsDatesAt(path) || typeof text !== "string" || isEncryptedNote(text) || !createdAfterModified(text)) return text;
  const value = valueOf(text, "modified");
  const match = FRONT.exec(text);
  if (!match) return text;
  let done = false;
  const lines = match[3].split(/(\r?\n)/).map((part) => {
    if (done || /^\r?\n$/.test(part)) return part;
    const key = /^([^:#\s][^:]*?)(\s*:\s*)(.*)$/.exec(part);
    if (!key || roleOfKey(key[1]) !== "created" || key[3].trim() === "") return part;
    done = true;
    return `${key[1]}${key[2]}${value}`;
  });
  if (!done) return text;
  return `${match[1]}---${match[2]}${lines.join("")}${match[4] ?? ""}---${match[5]}${text.slice(match[0].length)}`;
}
