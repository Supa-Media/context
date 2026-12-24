// The workspace object's trigram index (src/workspaceStore/grepIndex.js) against the grep that reads every note
// (src/workspaceStore/grepHere.js): whatever the notes, the edits since, the reader and the pattern, both answer the
// same lines.
//
// Sabotage record (temporary local edits, reverted, 2026-12-24):
//   the U+017F fold left out of `foldForIndex`           → "answers what reading every note answers" fails.
//   changed notes not read (`fresh` left empty)           → the same test fails.
//   `judge.sees` left out of `wants`                      → the same test fails.
//   the private tables asked for a team reader            → "answered from the team tables alone" fails.
//   `plan.crosses` ignored                                → "a match that takes in two lines" fails.
//
// The index only offers places to look, so its one way to be wrong is to leave a match out; these look for that.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { grepHere } from "../src/workspaceStore/grepHere.js";
import { partsOf, workspaceGrepIndex } from "../src/workspaceStore/grepIndex.js";
import { compileGlob, compileGrep, matchingLines, matchingLinesOfBytes, planGrep } from "../src/search/grep.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  const log = [];
  return {
    log,
    exec(query, ...binds) {
      log.push(query);
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "projects/secret", visibility: "private" },
    { prefix: "archive", visibility: "team" },
  ],
  notes: [],
};

function workspace() {
  const sql = durableSql();
  const objects = texObjects(sql);
  const rows = workspaceRows(sql);
  rows.putRules(RULES);
  const index = workspaceGrepIndex(sql, { rows });
  let at = 10;
  return {
    sql,
    rows,
    index,
    store: { sql, objects, rows, grepConcurrencyEnabled: false },
    row: (n, path, gone = false) => rows.put([{ id: `n${n}`, noteId: ID(n), path, kind: "file", uploaded: 1, at: (at += 1), gone }]),
    text: (n, text) => objects.put(`notes/${ID(n)}.md`, text),
    settle() {
      while (index.catchUp({ rows: 50, bytes: 1 << 20 }) > 0);
    },
  };
}

/** Every page of the index's answer, and every page of the exhaustive one, each as `path:line: text` in order. */
function fromIndex(ws, scope, { pattern, regex = false, caseSensitive = false, folder = "", files = null }, limit) {
  const options = { regex, caseSensitive };
  const matcher = compileGrep(pattern, options);
  assert.equal(matcher.error, undefined, pattern);
  const glob = files === null ? null : compileGlob(files).test;
  const judge = judgeFor(ws.rows, { scope, groups: [] });
  const out = [];
  let cursor = 0;
  do {
    const answer = ws.index.grep({ plan: planGrep(pattern, options), matcher, judge, folder, exact: null, glob, cursor, limit, maxBytes: 1 << 24, maxLines: 500 });
    assert.notEqual(answer, null, "the index answered");
    for (const note of answer.notes) for (const { line, text } of note.found) out.push(`${note.path}:${line}: ${text}`);
    cursor = answer.cursor;
  } while (cursor !== null);
  matcher.release();
  return out.sort();
}

async function fromEveryNote(ws, scope, ask, limit) {
  const out = [];
  let cursor;
  do {
    const answer = await grepHere(ws.store, judgeFor(ws.rows, { scope, groups: [] }), { ...ask, files: ask.files ?? undefined, limit, cursor }, { yieldTo: async () => {} });
    assert.equal(answer.error, undefined);
    for (const note of answer.notes) for (const { line, text } of note.found) out.push(`${note.path}:${line}: ${text}`);
    cursor = answer.cursor;
  } while (cursor !== null);
  return out.sort();
}

function random(seed) {
  let state = seed;
  const next = () => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  return { next, of: (list) => list[Math.floor(next() * list.length)], upTo: (n) => Math.floor(next() * n) };
}

const WORDS = ["deploy", "Deployed", "t_ab12", "t_cd34", "#730", "context#1648", "2026-12-24T09:11", "TODO(sam)", "naïve", "café", "日本語", "a\"b\"c", "ſky", "\u212Aey", "SKY", "key", "it's", "İstanbul", "x", "", "\t", "<!--c:ab12-->", "de<!--c:ab12-->ploy<!--/c:ab12-->", "🙂🙂", "0", "::", "overload memory", "the"];
const PATTERNS = [
  ["deploy"], ["DEPLOY", { caseSensitive: true }], ["t_ab12"], ["#730"], ["TODO(sam)"], ["naïve"], ["café"], ["日本"], ["a\"b"], ["sky"], ["key"], ["b1"], ["x"], ["istanbul"], ["it's"], ["🙂"], ["not anywhere"], ["y ke"],
  ["t_ab12|t_cd34", { regex: true }], ["^deploy", { regex: true }], ["deploy$", { regex: true }], ["\\bkey\\b", { regex: true }], ["over.*mem", { regex: true }], ["#(730|1648)\\b", { regex: true }],
  ["T09:1[0-9]", { regex: true }], ["(dep)?loy", { regex: true }], ["(?:deploy|x)", { regex: true }], ["sky\\s+key", { regex: true }], ["deploy\\s", { regex: true }], ["[^a]key", { regex: true }], ["\\Adeploy", { regex: true }],
  ["the\\z", { regex: true }], ["(?i)SKY", { regex: true, caseSensitive: true }], ["(?-i)SKY", { regex: true }], ["(?x) dep loy", { regex: true }], ["de{1}ploy", { regex: true }], ["(ab|a\"b){1,2}", { regex: true }], ["\\d{4}-\\d{2}", { regex: true }], ["deploy\\nthe", { regex: true }], ["[k-l]ey", { regex: true }], ["", { regex: true, skip: true }],
].filter(([, options]) => !options?.skip).map(([pattern, options = {}]) => ({ pattern, ...options }));

test("the index answers what reading every note answers, through edits, moves and deletes", { skip }, async () => {
  for (const seed of [1, 2, 3]) {
    const pick = random(seed);
    const ws = workspace();
    const line = () => Array.from({ length: pick.upTo(9) }, () => pick.of(WORDS)).join(pick.of([" ", " ", ""]));
    const body = () => Array.from({ length: pick.upTo(pick.next() < 0.2 ? 900 : 40) }, line).join(pick.of(["\n", "\n", "\r\n"]));
    const folder = () => pick.of(["projects/a", "projects/b", "projects/secret", "areas", "archive/projects", "archive"]);
    const texts = new Map();
    const write = (n, text) => {
      texts.set(n, text);
      ws.text(n, text);
    };
    for (let n = 0; n < 60; n += 1) {
      ws.row(n, `${folder()}/n${n}.md`);
      write(n, pick.next() < 0.05 ? `---\ncontext_encryption: v1\n---\ndeploy t_ab12\n` : pick.next() < 0.05 ? `\ufeff${body()}` : body());
    }
    ws.settle();
    for (let round = 0; round < 3; round += 1) {
      for (let change = 0; change < 12; change += 1) {
        const n = pick.upTo(64);
        const what = pick.next();
        if (what < 0.25 && texts.has(n)) ws.row(n, `${folder()}/n${n}.md`);
        else if (what < 0.35 && texts.has(n)) ws.row(n, `projects/gone/n${n}.md`, true);
        else if (what < 0.7 && texts.has(n)) {
          // An edit inside the note, which moves some parts and leaves others.
          const lines = texts.get(n).split("\n");
          lines.splice(pick.upTo(lines.length + 1), pick.upTo(3), line(), line());
          write(n, lines.join("\n"));
        } else {
          if (!texts.has(n)) ws.row(n, `${folder()}/n${n}.md`);
          write(n, body());
        }
      }
      // Asked first with the changes still waiting to be indexed, then after.
      for (const settled of [false, true]) {
        if (settled) ws.settle();
        for (const ask of PATTERNS) {
          const where = pick.of([{}, {}, { folder: "projects" }, { folder: "projects/a" }, { folder: "archive" }, { files: "projects/**/*.md" }, { files: "n1*.md" }]);
          for (const scope of ["team", "private"]) {
            const full = { ...ask, ...where };
            assert.deepEqual(fromIndex(ws, scope, full, pick.of([3, 100])), await fromEveryNote(ws, scope, full, 100), JSON.stringify({ seed, round, settled, scope, ...full }));
          }
        }
      }
    }
  }
});

test("a team reader is answered from the team tables alone, so a private match costs nothing they can see", { skip }, () => {
  const ws = workspace();
  ws.row(1, "projects/plan.md");
  ws.text(1, "nothing");
  for (let n = 2; n < 60; n += 1) {
    ws.row(n, `projects/secret/n${n}.md`);
    ws.text(n, "the hidden word is xylophone\n");
  }
  ws.settle();
  ws.sql.log.length = 0;
  assert.deepEqual(fromIndex(ws, "team", { pattern: "xylophone" }, 100), []);
  assert.equal(ws.sql.log.some((query) => query.includes("FROM ws_grep_private")), false);
  assert.equal(ws.sql.log.some((query) => query.includes("FROM chunks")), false, "and no private note is read");
  assert.equal(fromIndex(ws, "private", { pattern: "xylophone" }, 100).length, 58);
});

test("a rule that hides a folder is not answered from the old tables", { skip }, () => {
  const ws = workspace();
  ws.row(1, "projects/plan.md");
  ws.text(1, "xylophone\n");
  ws.settle();
  ws.rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, folders: [{ prefix: "projects", visibility: "private" }] });
  const ask = { plan: planGrep("xylophone"), matcher: compileGrep("xylophone"), judge: judgeFor(ws.rows, { scope: "team", groups: [] }), folder: "", exact: null, glob: null, cursor: 0, limit: 100, maxBytes: 1 << 24, maxLines: 500 };
  assert.equal(ws.index.grep(ask), null, "not served until the tables follow the rules");
  ws.settle();
  assert.deepEqual(ws.index.grep(ask).notes, []);
});

test("an edit to a long note writes only the parts it touched", { skip }, () => {
  const ws = workspace();
  const lines = Array.from({ length: 6000 }, (_, n) => `- entry ${n} ${Math.imul(n, 2654435761) >>> 0} said something about it`);
  ws.row(1, "projects/log.md");
  ws.text(1, lines.join("\n"));
  ws.settle();
  for (const at of [0, 3000, 6000]) {
    const edited = [...lines];
    edited.splice(at, 0, "- a new entry");
    ws.text(1, edited.join("\n"));
    ws.sql.log.length = 0;
    ws.settle();
    const written = ws.sql.log.filter((query) => query.startsWith("INSERT INTO ws_grep_team ")).length;
    assert.ok(written >= 1 && written <= 4, `${written} of ${partsOf(new TextEncoder().encode(edited.join("\n"))).length} parts`);
    ws.text(1, lines.join("\n"));
    ws.settle();
  }
});

test("a match that takes in two lines is found where the note is cut between them", { skip }, () => {
  const ws = workspace();
  const lines = Array.from({ length: 4000 }, (_, n) => (n % 2 === 0 ? `row ${n} ends with alpha` : `bravo starts row ${n}`));
  const text = lines.join("\n");
  const cuts = partsOf(new TextEncoder().encode(text)).filter((part) => part.line % 2 === 0);
  assert.ok(cuts.length > 3, "some cuts fall inside a match");
  ws.row(1, "projects/log.md");
  ws.text(1, text);
  ws.settle();
  const matcher = compileGrep("alpha\\s+bravo", { regex: true });
  const answer = ws.index.grep({ plan: planGrep("alpha\\s+bravo", { regex: true }), matcher, judge: judgeFor(ws.rows, { scope: "private", groups: [] }), folder: "", exact: null, glob: null, cursor: 0, limit: 5000, maxBytes: 1 << 24, maxLines: 5000 });
  assert.equal(answer.notes[0].found.length, 2000);
});

test("lines cut from bytes read as lines cut from text do", () => {
  const pick = random(9);
  const chars = ["a", "é", "日", "🙂", " ", "b"];
  for (let round = 0; round < 400; round += 1) {
    const run = (most) => Array.from({ length: pick.upTo(most) }, () => pick.of(chars)).join("");
    const text = `${run(5)}\n${run(pick.of([10, 300, 3000]))}needle${run(pick.of([10, 300, 3000]))}${pick.of(["", "\r"])}\n${run(4)}`;
    const matcher = compileGrep("needle");
    assert.deepEqual(matchingLinesOfBytes(new TextEncoder().encode(text), matcher, 10), matchingLines(text, matcher, 10));
    matcher.release();
  }
});
