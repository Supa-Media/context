/**
 * THE FACTS A RUN OF TEX IN A NOTE IS ASKED WITH, CHECKED THE SAME WAY ON BOTH SIDES
 * (`docs/decisions/texting-assistant/tex-service.md`, "Tex in a note and in mail").
 *
 * Context's routes (`apps/mcp/src/http/noteRunDoor.js`, `mailRunDoor.js`) check who asks and read the note as the
 * person, then hand Tex's Worker the facts; the Lab's run (in Tex's repository) checks them the
 * same way in-process. Pure: a body's shape, the workspace a session reaches, a `read_note` answer read as a note, and
 * the key a note's run log is kept under.
 */

const { isSheetPath, MAX_SHEET_ROWS } = require("../texShared/sheetCsv.cjs");

const MAX_ID = 128;
const MAX_PATH = 512;
const MAX_ASK = 4_000;
const MAX_ANCHOR_TEXT = 20_000;
const MAX_ANCHOR_CONTEXT = 400;
const MAX_HISTORY = 20;
const MAX_HISTORY_BODY = 4_000;
const MAX_WHO = 200;
const MAX_PENDING = 20_000;
/** The longest column name a sheet's cell may name. */
const MAX_COLUMN_CHARS = 200;
const ID_TEXT = /^[A-Za-z0-9_.:-]{1,128}$/;
/** The phrase for who a note is shared with, by the visibility its read gave (`read_note`'s `visibility:` line). */
const AUDIENCE = Object.freeze({ private: "only you", team: "the team it is shared with" });
const AUDIENCE_OTHER = "the people this note is shared with";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max, min = 0) => typeof value === "string" && value.length >= min && value.length <= max;

/** The cell a thread is on: `{ row, column }`, row counted from 0 in the file. */
function isSheetCell(value) {
  return isObject(value) && Number.isInteger(value.row) && value.row >= 0 && typeof value.column === "string" && value.column.length > 0 && value.column.length <= MAX_COLUMN_CHARS;
}

/**
 * The validated body, or the reason it is refused. Nothing in it is trusted past this point: every field is the shape
 * and size the route's contract names (D1 section 3).
 */
function parseRunBody(body) {
  if (!isObject(body)) return { error: "The body is not an object. Send a JSON object with workspace, path, thread, anchor, ask, history and pending." };
  const { workspace, noteId, path, thread, anchor, ask, history, pending, cell } = body;
  if (!text(workspace, MAX_ID, 1)) return { error: "workspace is missing. Send the note's workspace id or @name, then try again." };
  // The client's note id is optional and never trusted: the log's key is derived from the note as read (`logKeyOf`).
  if (noteId !== undefined && (!text(noteId, MAX_ID) || (noteId !== "" && !ID_TEXT.test(noteId)))) return { error: "noteId is not a note's id. Send it empty, then try again." };
  if (!text(path, MAX_PATH, 1)) return { error: `path is missing or too long. Send the note's path, up to ${MAX_PATH} characters, then try again.` };
  if (!text(thread, MAX_ID, 1)) return { error: "thread is missing. Send the comment thread's id, then try again." };
  if (!isObject(anchor) || !text(anchor.text, MAX_ANCHOR_TEXT) || !text(anchor.before, MAX_ANCHOR_CONTEXT) || !text(anchor.after, MAX_ANCHOR_CONTEXT)) {
    return { error: `anchor is not right. Send { text (up to ${MAX_ANCHOR_TEXT}), before and after (up to ${MAX_ANCHOR_CONTEXT}) }, then try again.` };
  }
  const words = typeof ask === "string" ? ask.trim() : "";
  if (words === "" || words.length > MAX_ASK) return { error: `The ask is empty or too long. Ask Tex in 1 to ${MAX_ASK} characters, then try again.` };
  if (!Array.isArray(history) || history.length > MAX_HISTORY) return { error: `history is too long. Send up to ${MAX_HISTORY} texts, then try again.` };
  for (const item of history) {
    if (!isObject(item) || !text(item.who, MAX_WHO) || !text(item.body, MAX_HISTORY_BODY)) {
      return { error: `A history text is not right. Send each as { who, body (up to ${MAX_HISTORY_BODY}) }, then try again.` };
    }
  }
  if (pending !== null && !text(pending, MAX_PENDING)) return { error: `pending is too long. Send null or up to ${MAX_PENDING} characters, then try again.` };
  // A thread on a sheet's cell names its cell: a row of the file (from 0) and a column. Only a sheet has cells.
  if (cell !== undefined && cell !== null && (!isSheetCell(cell) || cell.row >= MAX_SHEET_ROWS || !isSheetPath(path))) {
    return { error: "cell: send { row, column }" };
  }
  return {
    workspace,
    noteId,
    path,
    thread,
    anchor: { text: anchor.text, before: anchor.before, after: anchor.after },
    ask: words,
    history: history.map((item) => ({ who: item.who, body: item.body })),
    pending,
    cell: cell === undefined || cell === null ? null : { row: cell.row, column: cell.column },
  };
}

/**
 * The workspace the body names, if the person is a live member of it: an id or an `@name` the control plane's set holds.
 * `context` is what the read names: nothing for the person's own workspace, `@name` for another.
 */
function targetOf(session, workspace) {
  const covered = (session?.workspaces ?? []).find(
    (entry) => typeof entry?.workspaceId === "string" && (entry.workspaceId === workspace || (typeof entry.slug === "string" && entry.slug !== "" && `@${entry.slug}` === workspace)),
  );
  if (covered === undefined) return null;
  if (covered.workspaceId === session.workspaceId) return { workspaceId: covered.workspaceId, context: undefined };
  if (typeof covered.slug !== "string" || covered.slug === "") return null;
  return { workspaceId: covered.workspaceId, context: `@${covered.slug}` };
}

/** The text of a tool result, as the note reads have it (`texPage/notes.js` reads the same way). */
function textOf(result) {
  return (Array.isArray(result?.content) ? result.content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
}

/**
 * The note as the person can read it: `{ note, audience, noteId }`, or null when `read_note` refuses it, cannot find
 * it, or says it moved. The header lines are the tool's own (`etag`, `path`, `visibility`).
 */
async function readNoteAs(dispatch, path, context) {
  let result;
  try {
    result = await dispatch("read_note", { path, ...(context === undefined ? {} : { context }) });
  } catch {
    return null;
  }
  if (result?.isError === true) return null;
  const whole = textOf(result);
  const split = whole.indexOf("\n\n");
  const header = split === -1 ? whole : whole.slice(0, split);
  if (/^moved_from:/m.test(header)) return null;
  const visibility = /^visibility: (.+)$/m.exec(header)?.[1]?.trim() ?? null;
  const audience = visibility !== null && Object.hasOwn(AUDIENCE, visibility) ? AUDIENCE[visibility] : AUDIENCE_OTHER;
  const etag = /^etag: (.+)$/m.exec(header)?.[1]?.trim() ?? null;
  // A placed etag is `@workspace/noteId:version` (`apps/mcp/src/tools/etagPlace.js`); a bare one names no note.
  const placed = typeof etag === "string" ? /^@[a-z0-9][a-z0-9-]*\/([A-Za-z0-9_-]+):/.exec(etag) : null;
  return { note: split === -1 ? "" : whole.slice(split + 2), audience, noteId: placed?.[1] ?? null };
}

/**
 * The key a note's run log is kept under: the note's own id, as its placed etag names it, or a hash of its path for a
 * note without one. Never the id the client sent: a key it chose could write runs into a note it cannot read.
 */
async function logKeyOf(note, path) {
  if (typeof note?.noteId === "string" && ID_TEXT.test(note.noteId)) return note.noteId;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path)));
  return `p${[...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Whether `key` is one `logKeyOf` could have answered. */
function isLogKey(key) {
  return typeof key === "string" && ID_TEXT.test(key);
}

module.exports = { MAX_COLUMN_CHARS, isSheetCell, parseRunBody, targetOf, readNoteAs, logKeyOf, isLogKey };
