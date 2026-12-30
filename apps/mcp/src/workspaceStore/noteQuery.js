/** Read only the authorized folder keys. Compare the cached Markdown scalars
 * inside the workspace object so only one page of properties crosses the wire. */
import { parseDuration } from "../../../../packages/meetings/src/note.js";
import { diagnoseProject } from "../../../../packages/sdk/diagnoseProject.js";
import { lifecycleCandidatesOf } from "./projectSheets.js";
import { checkedQuery } from "../../../../packages/sdk/queryNotes.js";
import { changeCount } from "./treeFilesCache.js";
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

export function emptyQueryPage(aggregate) {
  const page = { kind: "noteQuery", rows: [], nextCursor: null };
  if (aggregate) page.aggregate = ["count", "sum"].includes(aggregate.op) ? 0 : null;
  return page;
}

// Aggregate inside the same bounded, authorized pass, before sorting or paging.
function reduction({ op, field }) {
  let n = 0;
  let value = 0;
  return {
    add(props) {
      if (op === "count") { n++; return; }
      const x = numeric(own(props, field));
      if (x === null) return;
      if (op === "min") value = n ? Math.min(value, x) : x;
      else if (op === "max") value = n ? Math.max(value, x) : x;
      else value += x;
      n++;
    },
    answer() {
      if (op === "count") return n;
      if (!n && op !== "sum") return null;
      return op === "avg" ? value / n : value;
    },
  };
}

export function queryFolderFacts({ sql, key, read, stale, parsed, sheets, uncached, repairLimit }) {
  // Reuse the same keys and stale-fact repair as a list. A bounded batch
  // avoids both a query per row and holding the entire folder's JSON in memory.
  const statement = `SELECT r.path, r.note_id AS noteId, ${key} AS key, o.etag, o.size,
      f.etag AS parsed, f.whole, f.place, f.sealed, f.props
    FROM ws_rows r INDEXED BY ws_rows_live_files
    LEFT JOIN objects o ON o.key = ${key}
    LEFT JOIN ws_facts f ON f.key = ${key}
    WHERE r.gone = 0 AND r.kind = 'file' AND r.path IN (SELECT value FROM json_each(?))`;
  function build(allowed, permitted, { where, sort, select, diagnose, aggregate, linksTo }, progress) {
    const reduce = progress?.reduce ?? (aggregate && reduction(aggregate));
    const [column] = Object.keys(sort);
    const direction = sort[column] === "desc" ? -1 : 1;
    const terms = Object.entries(where).flatMap(([k, conditions]) => Object.entries(conditions).map(([op, v]) => [k, op, v]));
    const paths = progress?.remaining ?? [...allowed.keys()];
    const found = progress?.found ?? [];
    const overflow = new Map();
    let linksLeft = progress?.linksLeft ?? 8192;
    let overflowBytes = 0;
    let sortBytes = progress?.sortBytes ?? 0;
    let repairs = 0;
    // Count old and new link rows. Even a complete replacement of one
    // maximally linked note fits, so every retry can make progress.
    const repair = { left: repairLimit };
    let bytes = 0;
    for (let at = 0; at < paths.length; at += 64) {
      const batch = paths.slice(at, at + 64);
      const notes = sql.exec(statement, JSON.stringify(batch)).toArray();
      if (notes.length !== batch.length || new Set(notes.map(row => row.path)).size !== batch.length) return { served: false };
      const prepared = [];
      let remaining;
      for (const [i, note] of notes.entries()) {
        if (!note.noteId || note.noteId !== allowed.get(note.path) || !note.key?.startsWith("notes/")) return { served: false };
        let facts, sealed;
        if (stale(note)) {
          // Every repaired record is reusable on retry. Never serve an old price.
          bytes += Number(note.size);
          const over = ++repairs > 100 || (repairs > 1 && bytes > 4 * 1024 * 1024);
          if (!over) facts = read(note, undefined, repair);
          if (over || repair.left < 0) {
            // A partial order is never an answer. On an unchanged retry, only
            // the unprocessed part of this batch needs to be read again.
            if (overflowBytes) return fail("retry_query");
            remaining = notes.slice(i).map(row => row.path).concat(paths.slice(at + batch.length));
            break;
          }
          sealed = facts === null;
        } else {
          facts = JSON.parse(note.props);
          sealed = note.sealed === 1;
        }
        // Without a move log the old place is needed by link repair. It
        // cannot answer a current backlink query and must not be overwritten.
        if (linksTo && typeof note.place === "string" && note.place !== note.path) return fail("incomplete_properties");
        if (!parsed(note)) {
          if (linksTo || !select || !note.etag || note.parsed !== note.etag ||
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
        prepared.push({ note, props });
      }
      // Probe only the visible source keys, after repairs. A popular target
      // elsewhere in the workspace cannot make this query expensive or signal
      // a hidden backlink. Never follow a bare title or open the target.
      let linked;
      if (linksTo && prepared.length) {
        const links = sql.exec(
          "SELECT key, (kind = 'path' AND target = ?) AS hit FROM ws_links INDEXED BY ws_links_key WHERE key IN (SELECT value FROM json_each(?)) LIMIT ?",
          linksTo, JSON.stringify(prepared.map(({ note }) => note.key)), linksLeft + 1,
        ).toArray();
        linksLeft -= links.length;
        if (linksLeft < 0) return fail("too_many_links");
        linked = new Set(links.filter(row => row.hit).map(row => row.key));
      }
      for (const { note, props } of prepared) {
        if (linked && !linked.has(note.key)) continue;
        if (reduce) {
          reduce.add(props);
          continue;
        }
        const [group, value] = rank(column === undefined ? undefined : own(props, column));
        // Bound retained UTF-16 text. Copy it so a short key cannot keep a
        // substring's entire source document alive across batches.
        if (group === 1 && (sortBytes += value.length * 2) > 2 * 1024 * 1024) return fail("sort_too_large");
        found.push({ path: note.path, noteId: note.noteId, version: note.etag, key: note.key, group,
          value: group === 1 ? structuredClone(value) : value });
      }
      if (remaining) return { remaining, reduce, found, sortBytes, overflow, linksLeft };
    }
    if (reduce) {
      const value = reduce.answer();
      return value === null || Number.isFinite(value) ? { value, overflow } : fail("aggregate_overflow");
    }
    found.sort((a, b) => a.group - b.group || direction * compare(a.value, b.value) || compare(a.noteId, b.noteId));
    // Include only reader-visible sheet versions in the snapshot, never a
    // parent template. A visibility change must invalidate earlier pages.
    if (diagnose) {
      for (let start = 0; start < found.length; start += 32) {
        const batch = found.slice(start, start + 32);
        for (const item of batch) {
          if (permitted.has(item.path)) item.sheet = permitted.get(item.path);
        }
        const paths = batch.map(item => item.sheet).filter(Boolean);
        if (!paths.length) continue;
        const versions = sheets.versions(paths);
        for (const item of batch) {
          const version = versions.get(item.sheet);
          if (version) {
            item.sheetEtag = version.etag;
            item.cold = !version.told && !version.oversized;
          }
        }
      }
    }
    // Release the sort values before retaining an order between requests.
    return { found: found.map(({ group, value, ...row }) => row), overflow };
  }

  // One order or bounded repair checkpoint per workspace object. Never cache
  // page properties. Save the change count before the first await. A write
  // anywhere on this connection (even a body ahead of its tree row) invalidates it.
  let last = null;
  return async function queryNotes({ folder, candidates, query, stamp, repeat, projections = [] }, sees, folderSees) {
    if (!Array.isArray(candidates) || candidates.length > QUERY_NOTES || !folderSees(folder)) return { served: false };
    const options = checkedQuery(query);
    const { where, sort, limit, cursor, select, diagnose, aggregate, linksTo } = options;
    const allowed = new Map();
    const permitted = new Map();
    for (const { path, noteId, sheetVisible } of candidates) {
      if (!path.startsWith(folder + "/") || !sees(path) || allowed.has(path)) return { served: false };
      allowed.set(path, noteId);
      if (diagnose && sheetVisible === true) {
        const sheet = lifecycleCandidatesOf(path)?.paths[0];
        if (sheet && sees(sheet)) permitted.set(path, sheet);
      }
    }
    // A cursor never grants access. Compare both authorities' current choices
    // exactly, even for rows outside this page or filtered out of this query.
    const identity = JSON.stringify([stamp, folder, where, sort, select, diagnose, aggregate, linksTo, [...allowed], [...permitted]]);
    let index = last && last.identity === identity && last.changes === changeCount(sql) ? last.index : null;
    // A second call for the same authorized page (excluding the internal
    // diagnosis enrichment pass). Never emit the identity, cursor or folder.
    if (index && !index.remaining && !projections.length && index.cursor === cursor && index.limit === limit &&
        typeof repeat === "function") repeat();
    if (!index || index.remaining) {
      last = null;
      index = build(allowed, permitted, options, index);
      if ("served" in index) return index;
      if (!index.overflow.size && identity.length <= 512 * 1024 &&
          (index.found ?? []).reduce((n, r) => n + r.path.length + r.noteId.length + r.key.length +
            r.version.length + (r.sheet?.length ?? 0) + (r.sheetEtag?.length ?? 0), 0) <= 768 * 1024) {
        const changes = changeCount(sql);
        if (changes !== null) last = { identity, changes, index };
      }
      if (index.remaining) return fail("retry_query");
    }
    index.cursor = cursor;
    index.limit = limit;
    if (aggregate) return { served: true, page: { ...emptyQueryPage(), aggregate: index.value } };
    // Materialize the page synchronously, before yielding the object.
    const { found, overflow } = index;
    const offset = cursor ? Number(cursor.split(".")[0]) : 0;
    const page = found.slice(offset, offset + limit);
    const source = sql.exec("SELECT key, props FROM ws_facts WHERE key IN (SELECT value FROM json_each(?))",
      JSON.stringify(page.map(row => row.key))).toArray();
    const byKey = new Map(source.map(row => [row.key, row.props]));
    const rows = [];
    const missing = [];
    let total = 0;
    let texts;
    for (const [i, { path, noteId, key, sheet, sheetEtag, cold }] of page.entries()) {
      const props = meetingProperties(overflow.get(key) ?? JSON.parse(byKey.get(key)).properties);
      const properties = select ? Object.fromEntries(select.filter(k => Object.hasOwn(props, k)).map(k => [k, props[k]])) : props;
      const row = { noteId, path, properties };
      if (diagnose) {
        if (i % 32 === 0) {
          const warm = page.slice(i, i + 32).filter(item => item.sheetEtag && !item.cold);
          texts = sheets.ownPage(warm.map(item => item.sheet));
        }
        // Ask the gateway only for visible, current versions on this page.
        // A cold read never changes the index, inboxes or the cursor digest.
        let text = null;
        if (sheetEtag && cold) {
          if (missing.length >= 8) break;
          const copy = projections.find(p => p.path === path && p.etag === sheetEtag);
          if (typeof copy?.text === "string") text = copy.text;
        } else if (sheetEtag) {
          const current = texts.get(sheet);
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
    if ((cursor || end < found.length) && !index.snapshot) index.snapshot = await sha256Hex(JSON.stringify([
      folder, where, sort, select, ...(linksTo ? [linksTo] : []), found.map(row => diagnose ? [row.noteId, row.path, row.version, row.sheetEtag ?? null] : [row.noteId, row.path, row.version]),
    ]));
    const snapshot = index.snapshot;
    if (cursor && (offset >= found.length || cursor !== offset + "." + snapshot)) return fail("stale_cursor");
    return { served: true, ...(missing.length ? { missing } : {}), page: { kind: "noteQuery", rows, nextCursor: end < found.length ? end + "." + snapshot : null } };
  };
}
