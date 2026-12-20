/**
 * `node scripts/check-do-sqlite-scans.mjs --self-test`: the guard's red and green paths, in a temporary tree, replaying
 * the three scans #1008 fixed. Kept apart from the guard so each file stays short; the guard hands in its own
 * functions, since importing it back from here would wait on its top-level `await`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";


function assert(cond, msg) {
  if (!cond) throw new Error(`self-test failed: ${msg}`);
}

/**
 * The three scans #1008 (2265b08348ca) fixed, replayed with their statements and schemas as they were before and after
 * that commit: `docAsks.js` pruned `ws_doc_ask_notes` by `at` with no index on it, `mailIndex.js` read the notes with a
 * summary by walking `ws_mail_index`, and `mailThreadsOp.js` matched a folder with `substr(path, 1, ?) = ?`, which no
 * index on `path` can seek.
 */
const WS_ROWS = `const SCHEMA = [
  \`CREATE TABLE IF NOT EXISTS ws_rows (
    id TEXT PRIMARY KEY, note_id TEXT, path TEXT NOT NULL, kind TEXT NOT NULL, storage_key TEXT, etag TEXT, size INTEGER,
    collaborates INTEGER NOT NULL DEFAULT 0, uploaded INTEGER, role TEXT, ord REAL, archive_of TEXT, sort TEXT,
    created INTEGER, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, own_at INTEGER NOT NULL DEFAULT 0, own_fields TEXT
  )\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_note ON ws_rows (note_id)\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_path ON ws_rows (path)\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_path_folded ON ws_rows (lower(path))\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_top ON ws_rows (path) WHERE gone = 0 AND instr(path, '/') = 0\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_jobs ON ws_rows (path) WHERE gone = 0 AND ((kind = 'folder' AND instr(path, '/') = 0) OR role IS NOT NULL)\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_live_folders ON ws_rows (path) WHERE gone = 0 AND kind = 'folder'\`,
  \`CREATE INDEX IF NOT EXISTS ws_rows_live_files_at ON ws_rows (at) WHERE gone = 0 AND kind = 'file'\`,
];
`;
const TEX_OBJECTS = `const schemaFor = ({ objects, chunks }) => [
  \`CREATE TABLE IF NOT EXISTS \${objects} (
    key TEXT PRIMARY KEY, etag TEXT NOT NULL, size INTEGER NOT NULL, uploaded INTEGER NOT NULL, chunks INTEGER NOT NULL
  )\`,
  \`CREATE TABLE IF NOT EXISTS \${chunks} (key TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (key, n))\`,
];
`;
const PR1008 = {
  "apps/mcp/src/workspaceStore/docAsks.js": {
    before: `const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_doc_asks (note_id TEXT NOT NULL, key TEXT NOT NULL, bot TEXT NOT NULL, due INTEGER, thread TEXT, at INTEGER NOT NULL, PRIMARY KEY (note_id, key))",
  "CREATE TABLE IF NOT EXISTS ws_doc_ask_notes (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
];
export function docAsksWatch(sql, { now = Date.now }) {
  function sync(noteId, at) {
    sql.exec("INSERT INTO ws_doc_ask_notes (note_id, at) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET at = excluded.at", noteId, at);
    sql.exec("DELETE FROM ws_doc_asks WHERE note_id IN (SELECT note_id FROM ws_doc_ask_notes WHERE at < ?)", at - DOC_ASKS_KEPT_MS);
    sql.exec("DELETE FROM ws_doc_ask_notes WHERE at < ?", at - DOC_ASKS_KEPT_MS);
  }
  return { sync };
}
`,
    fix: [
      '  "CREATE TABLE IF NOT EXISTS ws_doc_ask_notes (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",\n',
      '  "CREATE TABLE IF NOT EXISTS ws_doc_ask_notes (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",\n  "CREATE INDEX IF NOT EXISTS ws_doc_ask_notes_at ON ws_doc_ask_notes (at)",\n',
    ],
    fixed: /^SCAN ws_doc_ask_notes$/,
    scans: 2,
    fn: "sync",
  },
  "apps/mcp/src/workspaceStore/mailIndex.js": {
    before: `const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_mail_index (key TEXT PRIMARY KEY, etag TEXT NOT NULL, summary TEXT)",
  "CREATE TABLE IF NOT EXISTS ws_mail_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS objects_uploaded ON objects (uploaded)",
];
const KEY = "COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)";
const LATEST = \`NOT EXISTS (
  SELECT 1 FROM ws_rows later
  WHERE later.path = r.path AND later.gone = 0 AND later.kind = 'file'
    AND (later.at > r.at OR (later.at = r.at AND later.rowid > r.rowid))
)\`;
const BUILT_NOTES = \`SELECT r.path AS path, w.key AS key, o.etag AS etag, m.etag AS indexed, m.summary AS summary
  FROM (SELECT key FROM ws_mail_index WHERE summary IS NOT NULL UNION SELECT key FROM objects WHERE uploaded >= ?) w
  JOIN ws_rows r ON r.note_id = substr(w.key, 7, length(w.key) - 9)
  LEFT JOIN objects o ON o.key = w.key
  LEFT JOIN ws_mail_index m ON m.key = w.key
  WHERE \${KEY} = w.key AND r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md' AND \${LATEST}
  ORDER BY r.at\`;
export function workspaceMailIndex(sql) {
  return sql.exec(BUILT_NOTES, 0);
}
`,
    fix: [
      '  "CREATE TABLE IF NOT EXISTS ws_mail_index (key TEXT PRIMARY KEY, etag TEXT NOT NULL, summary TEXT)",\n',
      '  "CREATE TABLE IF NOT EXISTS ws_mail_index (key TEXT PRIMARY KEY, etag TEXT NOT NULL, summary TEXT)",\n  "CREATE INDEX IF NOT EXISTS ws_mail_index_with_summary ON ws_mail_index (key) WHERE summary IS NOT NULL",\n',
    ],
    fixed: /^SCAN ws_mail_index\b/,
    scans: 1,
    fn: "BUILT_NOTES",
  },
  "apps/mcp/src/workspaceStore/mailThreadsOp.js": {
    before: `export function threadsUnder(store, judge, { prefixes, all: everything = false, counts = false, now = Date.now() }) {
  for (const prefix of [...new Set(prefixes)].filter((prefix) => !isArchivedPath(prefix))) {
    const rows = all(
      store.sql.exec("SELECT id, kind, path, storage_key FROM ws_rows WHERE gone = 0 AND kind = 'file' AND substr(path, 1, ?) = ? ORDER BY path", prefix.length, prefix),
    ).filter((row) => typeof row.path === "string" && !row.path.slice(prefix.length).includes("/"));
  }
}
`,
    fix: [
      `"SELECT id, kind, path, storage_key FROM ws_rows WHERE gone = 0 AND kind = 'file' AND substr(path, 1, ?) = ? ORDER BY path", prefix.length, prefix)`,
      "\"SELECT id, kind, path, storage_key FROM ws_rows WHERE gone = 0 AND kind = 'file' AND path >= ? AND path < ? ORDER BY path\", prefix, `${prefix.slice(0, -1)}0`)",
    ],
    fixed: /^SCAN ws_rows USING INDEX ws_rows_path$/,
    scans: 1,
    fn: "threadsUnder",
  },
};

export function runSelfTest({ BASELINE_REL, checkRepo, describe, writeBaseline }) {
  const dir = mkdtempSync(join(tmpdir(), "do-sqlite-scan-guard-"));
  const put = (rel, text) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  const emptyBaseline = () => put(BASELINE_REL, JSON.stringify({ scans: {} }));
  try {
    put("apps/mcp/src/workspaceStore/rows.js", WS_ROWS);
    put("apps/mcp/src/texStore/objects.js", TEX_OBJECTS);
    put("apps/mcp/src/workspaceStore/rows.test.js", 'sql.exec("SELECT * FROM ws_rows WHERE kind = ?");\n');
    emptyBaseline();

    // 1. Before #1008, against an empty baseline: each of the three scans is caught, with file, line and function.
    for (const [rel, c] of Object.entries(PR1008)) put(rel, c.before);
    let res = checkRepo(dir);
    assert(!res.ok, "the scans #1008 fixed must fail against an empty baseline");
    for (const [rel, c] of Object.entries(PR1008)) {
      const hits = res.scans.filter((s) => s.file === rel && s.steps.some((step) => c.fixed.test(step)));
      assert(hits.length === c.scans, `${rel}: expected ${c.scans} scan(s) before #1008, got: ${res.scans.filter((s) => s.file === rel).map(describe).join("; ")}`);
      assert(hits.every((s) => s.fn === c.fn), `${rel}: expected function ${c.fn}, got ${hits.map((s) => s.fn).join(", ")}`);
      assert(res.errors.some((e) => e.startsWith(`${rel}:`)), `${rel}: no error reported`);
    }
    const threads = res.scans.find((s) => s.file.endsWith("mailThreadsOp.js"));
    assert(threads.line === 4 && /^SCAN ws_rows USING INDEX ws_rows_path$/.test(threads.steps[0]), `mailThreadsOp scan: ${describe(threads)}`);
    assert(!res.scans.some((s) => s.file.endsWith(".test.js")), "test files are not read");
    assert(res.stats.tables >= 7, `DDL from consts and DDL_PARAMS (objects, tex_objects) should build, got ${res.stats.tables} tables`);

    // 2. After #1008: none of the three remains. What does is the objects walk #1008 left in mailIndex's UNION (still
    // on main, baselined there), which the guard keeps reporting.
    for (const [rel, c] of Object.entries(PR1008)) {
      assert(c.before.includes(c.fix[0]), `${rel}: fixture fix anchor missing`);
      put(rel, c.before.replace(c.fix[0], c.fix[1]));
    }
    res = checkRepo(dir);
    for (const [rel, c] of Object.entries(PR1008)) {
      const left = res.scans.filter((s) => s.file === rel && s.steps.some((step) => c.fixed.test(step)));
      assert(left.length === 0, `${rel}: #1008's scan should be gone, got ${left.map(describe).join("; ")}`);
    }
    const leftover = res.scans.flatMap((s) => s.steps.map((step) => `${s.file} ${step}`));
    assert(
      leftover.length === 1 && /mailIndex\.js SCAN objects USING INDEX sqlite_autoindex_objects_1$/.test(leftover[0]),
      `only the objects walk should remain after #1008, got: ${leftover.join("; ")}`,
    );

    // 3. With the baseline at #1008's after state: the after state passes and the before state fails on all three files.
    let w = writeBaseline(dir, { allowInit: true });
    assert(w.ok, "init baseline");
    res = checkRepo(dir);
    assert(res.ok, `after #1008 should pass against its own baseline, got: ${res.errors.join("; ")}`);
    for (const [rel, c] of Object.entries(PR1008)) put(rel, c.before);
    res = checkRepo(dir);
    assert(!res.ok, "before #1008 must fail against the after baseline");
    for (const rel of Object.keys(PR1008)) {
      assert(res.errors.some((e) => e.startsWith(`${rel}:`) && e.includes("baseline allows")), `${rel}: regression not caught: ${res.errors.join("; ")}`);
    }

    // 4. The baseline only shrinks: a removed scan demands --write, which lowers it and never raises it.
    for (const [rel, c] of Object.entries(PR1008)) put(rel, c.before.replace(c.fix[0], c.fix[1]));
    const mailIndex = "apps/mcp/src/workspaceStore/mailIndex.js";
    rmSync(join(dir, mailIndex));
    res = checkRepo(dir);
    assert(!res.ok && res.errors.some((e) => e.includes("shrink the baseline")), `stale baseline must fail: ${res.errors.join("; ")}`);
    w = writeBaseline(dir);
    assert(w.ok, `shrinking --write: ${w.error}`);
    assert(!(mailIndex in JSON.parse(readFileSync(join(dir, BASELINE_REL), "utf8")).scans), "shrunk baseline drops the file");
    res = checkRepo(dir);
    assert(res.ok, `after shrink: ${res.errors.join("; ")}`);
    const docAsks = "apps/mcp/src/workspaceStore/docAsks.js";
    put(docAsks, PR1008[docAsks].before);
    w = writeBaseline(dir);
    assert(!w.ok && /Refusing to raise/.test(w.error), "--write must refuse to raise the baseline");
    for (const rel of Object.keys(PR1008)) rmSync(join(dir, rel), { force: true });
    // 4. Aliases resolve to their table; comments, prose and partial indexes are not findings; the annotation is honoured.
    emptyBaseline();
    put(
      "apps/mcp/src/workspaceStore/probe.js",
      [
        "// sql.exec(\"SELECT * FROM ws_rows WHERE kind = 'x'\") in a comment is not a query",
        'const note = "Select the folder to open";',
        "const re = /['\"]/g;",
        "export const aliased = (sql) => sql.exec(\"SELECT r.id FROM ws_rows r WHERE r.kind = 'file'\");",
        "export function tiny(sql) {",
        "  // full-scan-ok: ws_meta holds at most a handful of rows",
        '  return sql.exec("SELECT name, value FROM ws_meta");',
        "}",
        'const META = "CREATE TABLE IF NOT EXISTS ws_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)";',
        'const TOP = "CREATE INDEX IF NOT EXISTS ws_rows_top ON ws_rows (path) WHERE gone = 0";',
        "class Tree {",
        "  top(sql) {",
        '    return sql.exec("SELECT path FROM ws_rows WHERE gone = 0 ORDER BY path");',
        "  }",
        "}",
      ].join("\n"),
    );
    res = checkRepo(dir);
    assert(res.scans.length === 1, `only the aliased walk is a finding, got: ${res.scans.map(describe).join("; ")}`);
    assert(/SCAN r \(ws_rows\)/.test(res.scans[0].steps[0]) && res.scans[0].fn === "aliased" && res.scans[0].line === 4, describe(res.scans[0]));
    assert(res.stats.annotated === 1, `the annotated scan is counted, got ${res.stats.annotated}`);

    console.log("check-do-sqlite-scans self-test: PASS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
