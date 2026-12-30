/** Read only the authorized folder keys. Compare the cached Markdown scalars
 * inside the workspace object so only one page of properties crosses the wire. */
import { parseDuration } from "../../../../packages/meetings/src/note.js";
import { diagnoseProject } from "../../../../packages/sdk/diagnoseProject.js";
import { lifecycleCandidatesOf } from "./projectSheets.js";
import { checkedQuery } from "../../../../packages/sdk/queryNotes.js";
import { sha256Hex } from "../controlPlane/client.js";

export const QUERY_NOTES = 2000;
const RESPONSE_BYTES = 48 * 1024;
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;
function numeric(value) {
  if (typeof value !== "string" || !decimal.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// An older client can extend the readable clock without updating the
// numeric property. Compare, sort and project the same corrected value.
function meetingProperties(props) {
  const ms = props?.["duration-ms"];
  if (props?.type !== "meeting" || typeof ms !== "string" || !/^\d{1,12}$/.test(ms)) return props;
  const duration = parseDuration(props.duration, ms);
  return Number.isSafeInteger(duration) && duration > Number(ms)
    ? { ...props, "duration-ms": String(duration) }
    : props;
}

function matches(value, op, expected) {
  if (op === "exists") return (value !== undefined) === expected;
  if (op === "contains") return Array.isArray(value) ? value.includes(expected) : value?.includes(expected) === true;
  if (typeof value !== "string") return false;
  const actual = typeof expected === "number" ? numeric(value) : value;
  if (actual === null) return false;
  const right = typeof expected === "boolean" ? String(expected) : expected;
  switch (op) {
    case "eq": return actual === right;
    case "ne": return actual !== right;
    case "lt": return actual < right;
    case "lte": return actual <= right;
    case "gt": return actual > right;
    case "gte": return actual >= right;
    default: return false;
  }
}

// A fixed class order keeps mixed columns transitive. Missing values and
// lists come last in both directions. Equal prices break ties by note ID.
function rank(value) {
  if (typeof value !== "string") return [2, ""];
  const number = numeric(value);
  return number === null ? [1, value] : [0, number];
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const own = (props, key) => Object.hasOwn(props, key) ? props[key] : undefined;
const fail = error => ({ served: true, error });

export function queryFolderFacts({ sql, key, read, stale, parsed, sheets, uncached }) {
  // Reuse the same keys and stale-fact repair as a list. A bounded batch
  // avoids both a query per row and holding the entire folder's JSON in memory.
  const statement = `SELECT r.path, r.note_id AS noteId, ${key} AS key, o.etag, o.size,
      f.etag AS parsed, f.whole, f.place, f.sealed, f.props
    FROM ws_rows r INDEXED BY ws_rows_live_files
    LEFT JOIN objects o ON o.key = ${key}
    LEFT JOIN ws_facts f ON f.key = ${key}
    WHERE r.gone = 0 AND r.kind = 'file' AND r.path IN (SELECT value FROM json_each(?))`;
  return async function queryNotes({ folder, candidates, query, projections = [] }, sees, folderSees) {
    if (!Array.isArray(candidates) || candidates.length > QUERY_NOTES || !folderSees(folder)) return { served: false };
    const { where, sort, limit, cursor, select, diagnose } = checkedQuery(query);
    const [column] = Object.keys(sort);
    const direction = sort[column] === "desc" ? -1 : 1;
    const terms = Object.entries(where).flatMap(([k, conditions]) => Object.entries(conditions).map(([op, v]) => [k, op, v]));
    const allowed = new Map(candidates.map(({ path, noteId }) => [path, noteId]));
    const paths = [...allowed.keys()];
    const found = [];
    const overflow = new Map();
    let overflowBytes = 0;
    let sortBytes = 0;
    let repairs = 0;
    let bytes = 0;
    for (let at = 0; at < paths.length; at += 64) {
      const batch = paths.slice(at, at + 64);
      if (!batch.every(path => path.startsWith(folder + "/") && sees(path))) return { served: false };
      const notes = sql.exec(statement, JSON.stringify(batch)).toArray();
      if (notes.length !== batch.length) return { served: false };
      for (const note of notes) {
        if (!note.noteId || note.noteId !== allowed.get(note.path) || !note.key?.startsWith("notes/")) return { served: false };
        let facts, sealed;
        if (stale(note)) {
          // Every repaired record is reusable on retry. Never serve an old price.
          bytes += Number(note.size);
          if (++repairs > 100 || (repairs > 1 && bytes > 4 * 1024 * 1024)) return fail("retry_query");
          facts = read(note);
          sealed = facts === null;
        } else {
          facts = JSON.parse(note.props);
          sealed = note.sealed === 1;
        }
        if (!parsed(note)) {
          if (!select || !note.etag || note.parsed !== note.etag ||
              !Number.isSafeInteger(note.size) || note.size < 0 ||
              (overflowBytes += note.size) > 4 * 1024 * 1024) return fail("incomplete_properties");
          facts = uncached(note);
          if (facts === undefined) return fail("incomplete_properties");
          sealed = facts === null;
          if (!sealed) overflow.set(note.key, facts.properties);
        }
        if (sealed) continue;
        const props = meetingProperties(facts?.properties);
        if (!props) return fail("incomplete_properties");
        if (!terms.every(([k, op, v]) => matches(own(props, k), op, v))) continue;
        const [group, value] = rank(column === undefined ? undefined : own(props, column));
        // Bound retained UTF-16 text. Copy it so a short key cannot keep a
        // substring's entire source document alive across batches.
        if (group === 1 && (sortBytes += value.length * 2) > 2 * 1024 * 1024) return fail("sort_too_large");
        found.push({ path: note.path, noteId: note.noteId, version: note.etag, key: note.key, group,
          value: group === 1 ? structuredClone(value) : value });
      }
    }
    found.sort((a, b) => a.group - b.group || direction * compare(a.value, b.value) || compare(a.noteId, b.noteId));

    // Materialize the page synchronously, before yielding the object. Only
    // visible matches enter the digest. A different result requires a restart.
    const offset = cursor ? Number(cursor.split(".")[0]) : 0;
    const page = found.slice(offset, offset + limit);
    // Include only reader-visible sheet versions in the snapshot, never a
    // parent template. A visibility change must invalidate earlier pages.
    if (diagnose) {
      const permitted = new Set(candidates.filter(row => row.sheetVisible === true).map(row => row.path));
      for (let start = 0; start < found.length; start += 32) {
        const batch = found.slice(start, start + 32);
        for (const item of batch) {
          const own = lifecycleCandidatesOf(item.path)?.paths[0];
          if (own && permitted.has(item.path) && sees(own)) item.sheet = own;
        }
        const versions = sheets.versions(batch.map(item => item.sheet).filter(Boolean));
        for (const item of batch) {
          const version = versions.get(item.sheet);
          if (version) {
            item.sheetEtag = version.etag;
            item.cold = !version.told && !version.oversized;
          }
        }
      }
    }
    const source = sql.exec("SELECT key, props FROM ws_facts WHERE key IN (SELECT value FROM json_each(?))",
      JSON.stringify(page.map(row => row.key))).toArray();
    const byKey = new Map(source.map(row => [row.key, row.props]));
    const rows = [];
    const missing = [];
    let total = 0;
    for (const { path, noteId, key, sheet, sheetEtag, cold } of page) {
      const props = meetingProperties(overflow.get(key) ?? JSON.parse(byKey.get(key)).properties);
      const properties = select ? Object.fromEntries(select.filter(k => Object.hasOwn(props, k)).map(k => [k, props[k]])) : props;
      const row = { noteId, path, properties };
      if (diagnose) {
        // Ask the gateway only for visible, current versions on this page.
        // A cold read never changes the index, inboxes or the cursor digest.
        let text = null;
        if (sheetEtag && cold) {
          if (missing.length >= 8) break;
          const copy = projections.find(p => p.path === path && p.etag === sheetEtag);
          if (typeof copy?.text === "string") text = copy.text;
        } else if (sheetEtag) {
          const current = sheets.own(sheet);
          if (current?.etag === sheetEtag) text = current.text;
        }
        row.diagnosis = diagnoseProject(props, text);
      }
      total += new TextEncoder().encode(JSON.stringify(row)).length + 1;
      if (total > RESPONSE_BYTES) {
        if (!rows.length) return fail("select_fewer_properties");
        break;
      }
      if (cold && sheetEtag) missing.push({ path, etag: sheetEtag });
      rows.push(row);
    }
    const end = offset + rows.length;
    const snapshot = cursor || end < found.length ? await sha256Hex(JSON.stringify([
      folder, where, sort, select, found.map(row => diagnose ? [row.noteId, row.path, row.version, row.sheetEtag ?? null] : [row.noteId, row.path, row.version]),
    ])) : null;
    if (cursor && (offset >= found.length || cursor !== offset + "." + snapshot)) return fail("stale_cursor");
    return { served: true, ...(missing.length ? { missing } : {}), page: { kind: "noteQuery", rows, nextCursor: end < found.length ? end + "." + snapshot : null } };
  };
}
