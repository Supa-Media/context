import { isNotePath } from "../shared/src/texShared/fileKinds.cjs";
import { decodeSegment, normalizePath } from "../shared/src/texContract/notePath.cjs";
import { queryNotes } from "./queryNotes.js";

const defaults = { attempts: 64, rows: 2000, bytes: 3 * 1024 * 1024, retries: 2, restarts: 1 };
const maximum = { ...defaults, rows: defaults.rows * 2, bytes: defaults.bytes * 2 };

/** A single operation may include more than one signed-in read. Never refund
 * work when a snapshot goes stale or the caller needs a second projection. */
export function createReadBudget(limits = {}) {
  const left = { ...defaults, ...limits };
  for (const [key, value] of Object.entries(left)) {
    if (!Object.hasOwn(maximum, key) || !Number.isSafeInteger(value) || value < 0 || value > maximum[key]) {
      throw new TypeError("Invalid read budget");
    }
  }
  function check() {
    if (left.attempts < 0 || left.rows < 0 || left.bytes < 0) throw new Error("query_budget_exceeded");
  }
  return Object.freeze({
    attempt() {
      if (!left.rows || !left.bytes) throw new Error("query_budget_exceeded");
      left.attempts--;
      check();
    },
    account(rows, response = rows) {
      left.rows -= rows.length;
      check();
      const json = JSON.stringify(response);
      left.bytes -= json.length > left.bytes ? json.length : new TextEncoder().encode(json).length;
      check();
    },
    retry: () => left.retries-- > 0,
    restart: () => left.restarts-- > 0,
  });
}

/** Exactly the one layer served by notes.query, including child front notes. */
export function isNoteRowPath(path, folder) {
  if (typeof path !== "string" || !path.startsWith(folder + "/") || normalizePath(path) !== path) return false;
  const name = path.slice(folder.length + 1);
  if (decodeSegment(name.split("/")[0]).startsWith(".") || name === "about.md") return false;
  const parts = name.split("/");
  return parts.length === 1 ? name.length > 3 && isNotePath(name) :
    parts.length === 2 && parts[1] === "about.md";
}

/** Collect a complete one-level query. The host owns the authenticated read
 * and checks access on each page. Only a terminal page releases the rows. */
export async function readNoteRows(queryPage, input, budget = createReadBudget()) {
  const { folder, query } = queryNotes.request(input);
  if (normalizePath(folder) !== folder || query.cursor || query.aggregate) throw new TypeError("Expected a new folder query");
  const request = { ...input, folder };
  const rows = [];
  const ids = new Set();
  const paths = new Set();
  const cursors = new Set();
  let cursor;
  for (;;) {
    budget.attempt();
    let page;
    try {
      page = await queryPage(cursor ? { ...request, cursor } : { ...request });
    } catch (error) {
      if (error?.message === "retry_query" && budget.retry()) continue;
      if (error?.message !== "stale_cursor" || !cursor || !budget.restart()) throw error;
      rows.length = 0;
      ids.clear();
      paths.clear();
      cursors.clear();
      cursor = undefined;
      continue;
    }
    if (page?.error !== undefined || page?.kind !== "noteQuery" || !Array.isArray(page.rows) ||
        page.complete === false || page.partial === true || page.missing?.length || page.rows.length > query.limit) {
      throw new Error(typeof page?.error === "string" ? page.error : "note_query_unavailable");
    }
    budget.account(page.rows, page);
    if (rows.length + page.rows.length > defaults.rows) throw new Error("query_budget_exceeded");
    for (const row of page.rows) {
      if (typeof row?.noteId !== "string" || !row.noteId.trim() || ids.has(row.noteId) ||
          !isNoteRowPath(row.path, folder) || paths.has(row.path) ||
          !row.properties || typeof row.properties !== "object" || Array.isArray(row.properties)) {
        throw new Error("Invalid note page");
      }
      ids.add(row.noteId);
      paths.add(row.path);
      rows.push(row);
    }
    if (page.nextCursor === null) return rows;
    cursor = page.nextCursor;
    if (!page.rows.length || !cursor || cursors.has(cursor)) throw new Error("Invalid cursor");
    queryNotes.request({ ...request, cursor });
    cursors.add(cursor);
  }
}
