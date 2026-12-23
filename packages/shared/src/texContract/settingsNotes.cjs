/**
 * Tex's own settings notes in a person's `tex/` folder (`tex/heartbeat.md`, `tex/housekeeping.md`, `tex/dreams.md`,
 * `tex/attention.md`, ...), read and changed through one door: `call(name, args)`, an MCP tool call
 * (`read_note`, `write_note`, `archive_note`) as the person. Shared by the Tex page (`apps/mcp/src/http/texPage/notes.js`)
 * and Tex's settings changed by text (in Tex's repository), so both read and write alike.
 * Note text is never returned in an error: an error is one fixed word.
 */

const { frontMatter } = require("../texShared/routines.cjs");
const { CHECK_IN_TIMES_KEY, readCheckInTimes } = require("./checkInTimes.cjs");

/** Switches off Tex's daily tidy of their workspace. */
const HOUSEKEEPING_SETTINGS_PATH = "tex/housekeeping.md";
/** Switches off the nightly rewrite of About me; the summaries of their days still run. */
const DREAMS_SETTINGS_PATH = "tex/dreams.md";

/** Whether a settings note's front matter says `paused: yes` (or true, on). A note without front matter is on. */
function switchedOff(text) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return false;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---" || line.trim() === "...") return false;
    const match = /^\s*paused\s*:\s*(.+?)\s*$/i.exec(line);
    if (match) return /^(true|yes|on)$/i.test(match[1].replace(/^["']|["']$/g, ""));
  }
  return false;
}

/** The person's own check-in settings (`agent/checkIns.js`). */
const HEARTBEAT_SETTINGS_PATH = "tex/heartbeat.md";

const fail = (error) => ({ ok: false, error });

/** `@slug` for a context name, as the gateway's tools address one. */
function atName(name) {
  const text = String(name ?? "").trim();
  return text.startsWith("@") ? text : `@${text}`;
}

/** The `context` argument for a call, or nothing for the caller's own workspace. */
function ctx(context) {
  return typeof context === "string" && context !== "" ? { context: atName(context) } : {};
}

function textOf(result) {
  return (Array.isArray(result?.content) ? result.content : [])
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("\n");
}

/** A write's refusal as one fixed word. Its own text (a conflict carries the note) is never passed on. */
function refusalOf(result) {
  const head = textOf(result).split(/[:\n(]/, 1)[0].trim().toLowerCase();
  if (head.startsWith("conflict")) return "changed";
  if (head.startsWith("permission denied")) return "denied";
  return "failed";
}

/**
 * A note read through the door: `{ etag, note, moved }`, where `note` is the
 * whole note below the header lines. Null when it can't be read, is missing,
 * or has moved (a moved note is not the one that was asked for).
 */
async function readNote(call, path, context) {
  let result;
  try {
    result = await call("read_note", { path, ...ctx(context) });
  } catch {
    return null;
  }
  if (result?.isError === true) return null;
  const text = textOf(result);
  const split = text.indexOf("\n\n");
  const header = split === -1 ? text : text.slice(0, split);
  if (/^moved_from:/m.test(header)) return null;
  const etag = /^etag: (.+)$/m.exec(header)?.[1]?.trim() || null;
  return { etag, note: split === -1 ? "" : text.slice(split + 2) };
}

/** Write `content` to `path`, refusing a stale etag. `expectedEtag` null creates a new note. */
async function writeNote(call, path, content, expectedEtag, context) {
  const args = { path, content, ...(expectedEtag ? { expected_etag: expectedEtag } : {}), ...ctx(context) };
  let result;
  try {
    result = await call("write_note", args);
  } catch {
    return fail("failed");
  }
  return result?.isError === true ? fail(refusalOf(result)) : { ok: true };
}

/** Retract a note into the archive, the gateway's removal (`archive_note`, as `routine.js` `stopRoutine` uses it). */
async function archiveNote(call, path, expectedEtag, context) {
  let result;
  try {
    result = await call("archive_note", { path, expected_etag: expectedEtag, ...ctx(context) });
  } catch {
    return fail("failed");
  }
  return result?.isError === true ? fail(refusalOf(result)) : { ok: true };
}

/** A note split into its front matter lines (null when it has none) and its body. */
function splitNote(text) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "");
  const lines = raw.split("\n");
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === "---" || line === "...") return { front: lines.slice(1, i), body: lines.slice(i + 1).join("\n") };
    }
  }
  return { front: null, body: raw };
}

function joinNote(front, body) {
  return front === null || front.length === 0 ? body : `---\n${front.join("\n")}\n---\n${body}`;
}

/** The front matter lines with `key` set to `value` (replacing it in place), or removed when `value` is null. */
function setKey(front, key, value) {
  const same = new RegExp(`^${key}\\s*:`, "i");
  const out = [];
  let placed = false;
  for (const line of front) {
    if (!same.test(line.trim())) {
      out.push(line);
    } else if (value !== null && !placed) {
      out.push(`${key}: ${value}`);
      placed = true;
    }
  }
  if (value !== null && !placed) out.push(`${key}: ${value}`);
  return out;
}

/** The note's text with one front matter key set (or removed); a note with no front matter gains one. */
function withFrontKey(text, key, value) {
  const note = splitNote(text);
  return joinNote(setKey(note.front ?? [], key, value), note.body);
}

/** The check-in settings (`tex/heartbeat.md`): paused, looks at, quiet hours, chosen times. Defaults when the note is missing. */
async function readCheckinSettings(call) {
  const read = await readNote(call, HEARTBEAT_SETTINGS_PATH, null);
  if (read === null) return { looksAt: [], paused: false };
  const fields = frontMatter(read.note);
  const paused = /^(true|yes|on)$/i.test(String(fields.paused ?? "").replace(/^["']|["']$/g, "").trim());
  const looks = fields["looks-at"] ?? fields.looks ?? fields.looks_at;
  const looksAt = typeof looks === "string" ? looks.replace(/^\[|\]$/g, "").split(/\s*,\s*/).map((word) => word.trim()).filter(Boolean) : [];
  const quiet = fields["quiet-hours"] ?? fields.quiet ?? fields.quiet_hours;
  const times = readCheckInTimes(fields[CHECK_IN_TIMES_KEY]);
  return { looksAt, paused, ...(typeof quiet === "string" && quiet.trim() !== "" ? { quietHours: quiet.trim() } : {}), ...(times === null ? {} : { times }) };
}

/**
 * Tex's own jobs the person can switch off (`agent/texSwitches.js`): the daily
 * tidy and the nightly rewrite of About me, each on unless its note says
 * `paused: yes`. The same switch Tex flips from a text.
 */
const SWITCH_PATHS = Object.freeze({ housekeeping: HOUSEKEEPING_SETTINGS_PATH, dreams: DREAMS_SETTINGS_PATH });

/** `{ housekeeping, dreams }`, each true when on. A note that is missing or can't be read is on. */
async function readSwitches(call) {
  const on = async (path) => !switchedOff((await readNote(call, path, null))?.note ?? "");
  const [housekeeping, dreams] = await Promise.all([on(SWITCH_PATHS.housekeeping), on(SWITCH_PATHS.dreams)]);
  return { housekeeping, dreams };
}

/** Switch one of Tex's own jobs on or off: `paused: no` or `yes` in its note, made when it is missing. */
async function switchSet(call, name, on) {
  const path = Object.hasOwn(SWITCH_PATHS, name) ? SWITCH_PATHS[name] : null;
  if (path === null || typeof on !== "boolean") return fail("invalid");
  return await frontSet(call, path, "paused", on ? "no" : "yes");
}

/**
 * One front matter key of one of Tex's own settings notes in the person's `tex/` folder (`tex/heartbeat.md`,
 * `tex/attention.md`, ...), set to `value` or removed with null; the note is made when it is missing. For the Tex page's
 * switches and for a setting changed by text (`agent/settingsTools.js`).
 */
async function frontSet(call, path, key, value) {
  if (typeof path !== "string" || !/^tex\/[a-z-]+\.md$/.test(path)) return fail("invalid");
  let result;
  try {
    result = await call("read_note", { path });
  } catch {
    return fail("failed");
  }
  const missing = result?.isError === true && /^not found\b/i.test(textOf(result).trim());
  if (result?.isError === true && !missing) return fail("failed");
  const read = missing ? { etag: null, note: "" } : await readNote(call, path, null);
  if (read === null || (!missing && !read.etag)) return fail("no_etag");
  return writeNote(call, path, withFrontKey(read.note, key, value), read.etag, null);
}

module.exports = {
  HEARTBEAT_SETTINGS_PATH,
  HOUSEKEEPING_SETTINGS_PATH,
  DREAMS_SETTINGS_PATH,
  SWITCH_PATHS,
  switchedOff,
  fail,
  atName,
  ctx,
  textOf,
  refusalOf,
  readNote,
  writeNote,
  archiveNote,
  splitNote,
  joinNote,
  setKey,
  withFrontKey,
  readCheckinSettings,
  readSwitches,
  switchSet,
  frontSet,
};
