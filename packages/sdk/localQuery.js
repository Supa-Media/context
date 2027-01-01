import { sha256 } from "../shared/src/texContract/objectEtag.cjs";
import { normalizePath } from "../shared/src/texContract/notePath.cjs";
import { numeric, valueMatches, sortRank, compareSorted, ownValue, reduction } from "./noteOrder.js";
import { queryNotes } from "./queryNotes.js";
import { isNoteRowPath } from "./readNoteRows.js";

const maxRows = 2000;
const encoder = new TextEncoder();
function digest(value) {
  return Array.from(sha256(encoder.encode(JSON.stringify(value))), byte => byte.toString(16).padStart(2, "0")).join("");
}

// SQLite's path index compares UTF-8 bytes. JS string order differs for
// supplementary characters, which can change a floating-point sum.
function byPath(a, b) {
  const left = a.bytes;
  const right = b.bytes;
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return left.length - right.length;
}

function validProperties(props) {
  return props && [null, Object.prototype].includes(Object.getPrototypeOf(props)) &&
    props.type !== "meeting" && Object.values(props).every(value =>
      typeof value === "string" || (Array.isArray(value) && value.every(item => typeof item === "string")));
}

/** The caller supplies a complete, authorized folder copy. A miss leaves the question to the server. */
export function answerLocally(rows, input) {
  if (!Array.isArray(rows) || rows.length > maxRows || !input ||
      ["offer", "linksTo", "diagnose"].some(key => Object.hasOwn(input, key))) return null;
  let request;
  try {
    request = queryNotes.request(input);
  } catch {
    return null;
  }
  const { folder, query: { cursor, ...query } } = request;
  if (normalizePath(folder) !== folder) return null;
  const { where, sort, select, limit, aggregate } = query;
  const terms = Object.entries(where).flatMap(([k, conditions]) =>
    Object.entries(conditions).map(([op, v]) => [k, op, v]));
  const ids = new Set();
  const paths = new Set();
  const found = [];
  for (const row of rows) {
    const { noteId, path, properties } = row ?? {};
    if (typeof noteId !== "string" || !noteId.trim() || ids.has(noteId) ||
        typeof path !== "string" || paths.has(path) || !validProperties(properties)) return null;
    ids.add(noteId);
    paths.add(path);
    if (isNoteRowPath(path, folder) && terms.every(([k, op, v]) => valueMatches(ownValue(properties, k), op, v))) {
      found.push({ noteId, path, properties });
    }
  }
  const page = { kind: "noteQuery", rows: [], nextCursor: null };
  if (aggregate) {
    const reduce = reduction(aggregate);
    // Follow the workspace path index even when the mirror returned rows in another order.
    if (aggregate.op === "sum" || aggregate.op === "avg") {
      // Beyond one SQL batch the server's candidate order is unknown.
      // Only add when every possible intermediate sum is an exact integer.
      if (rows.length > 64) {
        let magnitude = 0;
        for (const row of found) {
          const x = numeric(ownValue(row.properties, aggregate.field));
          if (x === null) continue;
          magnitude += Math.abs(x);
          if (!Number.isSafeInteger(x) || !Number.isSafeInteger(magnitude)) return null;
        }
      } else {
        for (const row of found) row.bytes = encoder.encode(row.path);
        found.sort(byPath);
      }
    }
    for (const row of found) reduce.add(row.properties);
    const value = reduce.answer();
    return value === null || Number.isFinite(value) ? { ...page, aggregate: value } : null;
  }

  const [column] = Object.keys(sort);
  const direction = sort[column] === "desc" ? -1 : 1;
  let sortBytes = 0;
  for (const row of found) {
    [row.group, row.value] = sortRank(column === undefined ? undefined : ownValue(row.properties, column));
    if (row.group === 1 && (sortBytes += row.value.length * 2) > 2 * 1024 * 1024) return null;
  }
  found.sort((a, b) => a.group - b.group || direction * compareSorted(a.value, b.value) || compareSorted(a.noteId, b.noteId));

  // Positions above the server's row cap still fit the SDK cursor grammar.
  let snapshot;
  function cursorAt(position) {
    snapshot ??= digest([folder, query, rows
      .map(({ noteId, path, properties }) => [noteId, path, properties])
      .sort((a, b) => compareSorted(a[0], b[0]))]);
    return (maxRows + position) + "." + digest([snapshot, position]);
  }
  const offset = cursor ? Number(cursor.split(".")[0]) - maxRows : 0;
  if (cursor && (offset <= 0 || offset >= found.length || cursor !== cursorAt(offset))) return null;
  let bytes = 0;
  for (const { noteId, path, properties } of found.slice(offset, offset + limit)) {
    const keys = select ?? Object.keys(properties);
    const projected = Object.fromEntries(keys.filter(key => Object.hasOwn(properties, key)).map(key => {
      const value = properties[key];
      return [key, Array.isArray(value) ? value.slice() : value];
    }));
    const row = { noteId, path, properties: projected };
    bytes += encoder.encode(JSON.stringify(row)).length + 1;
    if (bytes > 48 * 1024) {
      if (!page.rows.length) return null;
      break;
    }
    page.rows.push(row);
  }
  const end = offset + page.rows.length;
  if (end < found.length) page.nextCursor = cursorAt(end);
  return page;
}
