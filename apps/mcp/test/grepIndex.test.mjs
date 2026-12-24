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
//   Paths, paging and turns, each on its own:
//   no `sync` after a turn, a changed note's number not skipped, a taken note not dropped, `judge.sees` left out
//                                                         → "whatever changes while others are let in" fails.
//   a note moved behind the page's start left out, or an edited one there given again → "moved behind the page's start".
//   the member or guest rules not compared after a turn    → "rules that change while others are let in" fails.
//   paths sorted as JavaScript sorts, encrypted ones not counted, the archive told by the glob, a cursor ignored
//                                                         → "the index gives today's pages" fails.
//   only the first page of offered parts taken            → "a pattern thousands of notes hold" fails.
//   a page ended between two notes at one path            → "two notes at one path" fails.
//   no turns taken                                        → "lets other requests in on today's budget" fails.
//   the error not caught, its message logged, the matcher freed twice → "one that throws" fails.
//   a hidden folder asked as itself                       → "a hidden folder is asked of the index" fails.
//
// The index only offers places to look, so its one way to be wrong is to leave a match out; these look for that.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { GREP_SLICE_BYTES, GREP_SLICE_NOTES, grepHere } from "../src/workspaceStore/grepHere.js";
import { takeWideGrepTurn, WIDE_GREPS } from "../src/workspaceStore/grepConcurrency.js";
import { compareKeys } from "../src/tree/served.js";
import { partsOf, workspaceGrepIndex } from "../src/workspaceStore/grepIndex.js";
import { slotsOf } from "../src/workspaceStore/grepIndexParts.js";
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
async function fromIndex(ws, scope, { pattern, regex = false, caseSensitive = false, folder = "", files = null }, limit) {
  const options = { regex, caseSensitive };
  const matcher = compileGrep(pattern, options);
  assert.equal(matcher.error, undefined, pattern);
  const glob = files === null ? null : compileGlob(files).test;
  const judge = judgeFor(ws.rows, { scope, groups: [] });
  const out = [];
  let cursor = null;
  do {
    const answer = await ws.index.grep({ plan: planGrep(pattern, options), matcher, judge, folder, exact: null, glob, cursor, limit, maxBytes: 1 << 24, maxLines: 500 });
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
  ["T09:1[0-9]", { regex: true }], ["(dep)?loy", { regex: true }], ["(dep)?key", { regex: true }], ["key\\s+the", { regex: true }], ["(?:deploy|x)", { regex: true }], ["sky\\s+key", { regex: true }], ["deploy\\s", { regex: true }], ["[^a]key", { regex: true }], ["\\Adeploy", { regex: true }],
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
            assert.deepEqual(await fromIndex(ws, scope, full, pick.of([3, 100])), await fromEveryNote(ws, scope, full, 100), JSON.stringify({ seed, round, settled, scope, ...full }));
          }
        }
      }
    }
  }
});

test("a team reader is answered from the team tables alone, so a private match costs nothing they can see", { skip }, async () => {
  const ws = workspace();
  ws.row(1, "projects/plan.md");
  ws.text(1, "nothing");
  for (let n = 2; n < 60; n += 1) {
    ws.row(n, `projects/secret/n${n}.md`);
    ws.text(n, "the hidden word is xylophone\n");
  }
  ws.settle();
  ws.sql.log.length = 0;
  assert.deepEqual(await fromIndex(ws, "team", { pattern: "xylophone" }, 100), []);
  assert.equal(ws.sql.log.some((query) => query.includes("ws_grep_private")), false);
  assert.equal(ws.sql.log.some((query) => query.includes("FROM chunks")), false, "and no private note is read");
  assert.equal((await fromIndex(ws, "private", { pattern: "xylophone" }, 100)).length, 58);
});

test("a rule that hides a folder is not answered from the old tables", { skip }, async () => {
  const ws = workspace();
  ws.row(1, "projects/plan.md");
  ws.text(1, "xylophone\n");
  ws.settle();
  ws.rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, folders: [{ prefix: "projects", visibility: "private" }] });
  const ask = { plan: planGrep("xylophone"), matcher: compileGrep("xylophone"), judge: judgeFor(ws.rows, { scope: "team", groups: [] }), folder: "", exact: null, glob: null, cursor: null, limit: 100, maxBytes: 1 << 24, maxLines: 500 };
  assert.equal(await ws.index.grep(ask), null, "not served until the tables follow the rules");
  ws.settle();
  assert.deepEqual((await ws.index.grep(ask)).notes, []);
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

test("a match that takes in two lines is found where the note is cut between them", { skip }, async () => {
  const ws = workspace();
  const lines = Array.from({ length: 4000 }, (_, n) => (n % 2 === 0 ? `row ${n} ends with alpha` : `bravo starts row ${n}`));
  const text = lines.join("\n");
  const cuts = partsOf(new TextEncoder().encode(text)).filter((part) => part.line % 2 === 0);
  assert.ok(cuts.length > 3, "some cuts fall inside a match");
  ws.row(1, "projects/log.md");
  ws.text(1, text);
  ws.settle();
  const matcher = compileGrep("alpha\\s+bravo", { regex: true });
  const answer = await ws.index.grep({ plan: planGrep("alpha\\s+bravo", { regex: true }), matcher, judge: judgeFor(ws.rows, { scope: "private", groups: [] }), folder: "", exact: null, glob: null, cursor: null, limit: 5000, maxBytes: 1 << 24, maxLines: 5000 });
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

/** One page through `grepHere`, from the index or from the grep that reads every note. */
const page = (ws, scope, ask, { index = true, yieldTo = async () => {}, grepIndex = ws.index } = {}) =>
  grepHere({ ...ws.store, grepIndex, grepIndexServes: index }, judgeFor(ws.rows, { scope, groups: [] }), ask, { yieldTo });

/** Every page of an answer; `index` says for each whether the index is asked. */
async function pagesOf(ws, scope, ask, index) {
  const pages = [];
  let cursor;
  do {
    const asked = index(pages.length);
    const answer = await page(ws, scope, { ...ask, cursor }, { index: asked });
    assert.equal(answer.served, true);
    assert.equal(answer.indexed === true, asked, "answered by the one asked");
    pages.push(answer);
    assert.ok(pages.length < 500, "a grep that never ends");
    cursor = answer.cursor;
  } while (cursor !== null);
  return pages;
}
const withNotes = (pages) => pages.map(({ notes }) => notes).filter((notes) => notes.length > 0);

/** Every place in the wide line taken, over one store object (a line belongs to it), until `end()`. */
async function lineFull(store) {
  const turns = [];
  for (let n = 0; n < WIDE_GREPS; n += 1) turns.push(await takeWideGrepTurn(store));
  return () => turns.forEach((turn) => turn.end());
}

/** Notes whose numbers, paths and matches are in no order together. */
function scattered(count, text, tops = ["\u{1f600}", "\uffee"]) {
  const ws = workspace();
  const pick = random(count);
  for (let n = 0; n < count; n += 1) {
    ws.row(n, `${pick.of(["projects/b", "projects/a", "projects/secret", "areas", "projects", "archive", ...tops])}/${pick.upTo(1e6)}-${n}.md`);
    ws.text(n, text(n, pick));
  }
  ws.settle();
  return ws;
}

test("through grepHere, the index gives today's pages, and a page goes on from either", { skip }, async () => {
  const ws = scattered(160, (n, pick) => (n % 41 === 0 ? "---\ncontext_encryption: v1\n---\nneedle\n" : `row ${n}\n${"needle\nhay\n".repeat(pick.upTo(4))}`));
  const asks = [{}, { folder: "projects" }, { folder: "projects/a" }, { folder: "archive" }, { files: "projects/**/*7.md" }, { folder: "projects", files: "projects/b/*" }, { folder: "projects/a", files: "projects/b/*" }, { files: "archive/**" }, { folder: "nowhere" }, { folder: "projects/secret" }];
  const one = ws.rows.filesUnder("projects/a/")[3].path;
  asks.push({ files: one }, { files: `/${one} ` }, { folder: "projects/b", files: one });
  for (const scope of ["team", "private"]) {
    for (const where of asks) {
      for (const [pattern, regex] of [["needle", false], ["ow 1", false], ["w", false], ["row \\d+7$", true], ["hay\\nneedle", true]]) {
        for (const limit of [3, 500]) {
          const ask = { pattern, regex, limit, ...where };
          const what = JSON.stringify({ scope, ...ask });
          const today = await pagesOf(ws, scope, ask, () => false);
          const indexed = await pagesOf(ws, scope, ask, () => true);
          assert.deepEqual(withNotes(indexed), withNotes(today), what);
          assert.deepEqual(indexed.map(({ total, before, queueWaitMs }) => [total, before, queueWaitMs]), indexed.map(() => [null, null, 0]));
          const locked = (pages) => pages.reduce((sum, { encrypted }) => sum + encrypted, 0);
          assert.equal(locked(indexed), locked(today), `encrypted notes counted alike: ${what}`);
          for (const turn of [0, 1]) assert.deepEqual(withNotes(await pagesOf(ws, scope, ask, (n) => n % 2 === turn)).flat(), withNotes(today).flat(), `in turns, ${what}`);
        }
      }
    }
  }
});

test("a pattern thousands of notes hold is answered in path order too", { skip }, async () => {
  // More parts than one page of the index's (2,048) and more notes than are looked up by number (500).
  const ws = scattered(3000, (n) => `needle ${n}${n % 9 === 0 ? " rare" : ""}${n % 5 === 0 ? " some" : ""}\n`, Array(6).fill("projects/c"));
  for (const scope of ["team", "private"]) {
    for (const ask of [{ pattern: "needle", limit: 400 }, { pattern: "needle", folder: "projects/a", limit: 100 }, { pattern: "needle", folder: "projects", limit: 500 }, { pattern: "some", limit: 200 }, { pattern: "rare", limit: 50 }]) {
      assert.deepEqual(withNotes(await pagesOf(ws, scope, ask, () => true)), withNotes(await pagesOf(ws, scope, ask, () => false)), JSON.stringify({ scope, ...ask }));
    }
  }
});

test("two notes at one path are never split by a page's end", { skip }, async () => {
  const ws = workspace();
  for (const n of [1, 2, 3]) {
    ws.row(n, n === 3 ? "projects/z.md" : "projects/twin.md");
    ws.text(n, `needle ${n}\n`);
  }
  ws.settle();
  const [first, second] = await pagesOf(ws, "team", { pattern: "needle", limit: 1 }, () => true);
  assert.deepEqual(first.notes.map((note) => note.found[0].text).sort(), ["needle 1", "needle 2"]);
  assert.deepEqual(second.notes.map((note) => note.path), ["projects/z.md"]);
});

test("an index too far behind, or one that throws, leaves today's grep to answer", { skip }, async () => {
  const ws = scattered(150, (n) => `needle ${n}\n`);
  const ask = { pattern: "needle", limit: 500 };
  const today = await page(ws, "private", ask, { index: false });
  for (let n = 0; n < 101; n += 1) ws.text(n, `needle ${n}\n `);
  assert.deepEqual(await page(ws, "private", ask), today, "whole, with its counts");
  ws.settle();
  assert.equal((await page(ws, "private", ask)).indexed, true);

  const logged = [];
  const error = console.error;
  console.error = (line) => logged.push(line);
  let released = 0;
  try {
    const broken = {
      async grep({ matcher, yieldTo }) {
        const { release } = matcher;
        matcher.release = () => {
          released += 1;
          release();
        };
        await yieldTo();
        throw new Error("fts5: syntax error near needle in projects/a.md");
      },
    };
    assert.deepEqual(await page(ws, "private", ask, { grepIndex: broken }), today);
  } finally {
    console.error = error;
  }
  assert.equal(released, 1, "the matcher both used is freed once");
  assert.deepEqual(logged, ['{"event":"grep_index_failed","kind":"Error"}'], "counted, with nothing of the pattern, a path or a note");
  assert.deepEqual(await page(ws, "private", ask, { grepIndex: null }), today, "no index at all");
});

test("a hidden folder is asked of the index as an absent one is", { skip }, async () => {
  const ws = scattered(200, (n) => `needle ${n}\n`);
  // Somebody who holds a name is answered from the private tables too, where the hidden folder's notes are.
  for (const groups of [[], ["@ada"]]) {
    const work = async (folder) => {
      const answered = [];
      const { exec } = ws.sql;
      ws.sql.exec = (query, ...binds) => {
        const answer = exec(query, ...binds);
        answered.push([query, answer.toArray().length]);
        return answer;
      };
      const answer = await grepHere({ ...ws.store, grepIndex: ws.index, grepIndexServes: true }, judgeFor(ws.rows, { scope: "team", groups }), { pattern: "needle", folder }, { yieldTo: async () => {} });
      ws.sql.exec = exec;
      return { answer, answered };
    };
    const hidden = await work("projects/secret");
    assert.equal(hidden.answer.indexed, true);
    assert.deepEqual(hidden.answer.notes, []);
    assert.deepEqual(hidden, await work("areas/none"));
    assert.deepEqual(hidden, await work("projects/none"));
  }
});

test("a long answer from the index lets other requests in on today's budget", { skip }, async () => {
  const ws = scattered(300, (n) => `needle ${n}\n${"x".repeat(n % 50 === 0 ? GREP_SLICE_BYTES : 10)}\n`);
  let reads = 0;
  let longest = 0;
  let bytes = 0;
  const exec = ws.sql.exec;
  ws.sql.exec = (query, ...binds) => {
    const answer = exec(query, ...binds);
    if (/^SELECT data FROM chunks/.test(query)) {
      reads += 1;
      bytes += answer.toArray().reduce((sum, { data }) => sum + data.byteLength, 0);
      longest = Math.max(longest, reads);
      assert.ok(reads === 1 || bytes < 2 * GREP_SLICE_BYTES + 1000, `${bytes} bytes in one turn`);
    }
    return answer;
  };
  const answer = await page(ws, "private", { pattern: "needle", limit: 500 }, { yieldTo: async () => void (reads = bytes = 0) });
  assert.equal(answer.indexed, true);
  assert.ok(answer.read > 200);
  assert.ok(longest <= GREP_SLICE_NOTES, `${longest} notes in one turn`);
});

test("whatever changes while others are let in, the answer is the notes as they are at its end", { skip }, async () => {
  let turns = 0;
  let fell = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const pick = random(seed * 7919);
    const texts = () => pick.of(["needle a\n", "needle b\nneedle c\n", "hay\n", "nee<!--c:ab12-->dle\n", "---\ncontext_encryption: v1\n---\nneedle\n"]);
    const ws = scattered(180, texts);
    const gone = new Set();
    let next = 180;
    const folder = () => pick.of(["projects/a", "projects/b", "projects/secret", "areas", "archive", "projects"]);
    const change = async () => {
      turns += 1;
      for (let one = pick.upTo(5); one > 0; one -= 1) {
        const n = pick.upTo(next);
        const what = pick.next();
        if (gone.has(n)) continue;
        if (what < 0.35) ws.text(n, texts());
        else if (what < 0.75) ws.row(n, `${folder()}/${pick.upTo(1e6)}-${n}.md`);
        else if (what < 0.85) {
          gone.add(n);
          ws.row(n, `projects/${n}.md`, true);
        } else {
          ws.text(next, texts());
          ws.row(next, `${folder()}/${pick.upTo(1e6)}-${next}.md`);
          next += 1;
        }
      }
      if (pick.next() < 0.5) ws.index.catchUp({ rows: 1 + pick.upTo(6) });
    };
    const scope = pick.of(["team", "private"]);
    const ask = { pattern: pick.of(["needle", "e"]), limit: pick.of([40, 90, 500]), ...pick.of([{}, {}, { folder: "projects" }]) };
    const answer = await page(ws, scope, ask, { yieldTo: change });
    if (answer.indexed !== true) {
      fell += 1;
      continue;
    }
    const now = [];
    let cursor;
    do {
      const today = await page(ws, scope, { ...ask, limit: 500, cursor }, { index: false });
      now.push(...today.notes);
      cursor = today.cursor;
    } while (cursor !== null);
    const due = now.filter(({ path }) => answer.cursor === null || compareKeys(path, answer.cursor) <= 0);
    assert.deepEqual(answer.notes, due, JSON.stringify({ seed, scope, ...ask }));
  }
  assert.ok(turns > 60, `${turns} turns`);
  assert.equal(fell, 0);
});

test("a note moved behind the page's start while others are let in is still on the page", { skip }, async () => {
  const ws = workspace();
  for (let n = 0; n < 60; n += 1) {
    ws.row(n, `projects/m/${String(n).padStart(2, "0")}.md`);
    ws.text(n, `needle ${n}\n`);
  }
  ws.settle();
  for (const settled of [false, true]) {
    let moved = false;
    const from = settled ? 50 : 40;
    const answer = await page(ws, "team", { pattern: "needle", limit: 500, cursor: "projects/m/09.md" }, {
      yieldTo: async () => {
        if (moved) return;
        moved = true;
        ws.row(from, `projects/a/${from}.md`);
        ws.text(3, "needle 3, edited where the last page was\n");
        if (settled) ws.settle();
      },
    });
    assert.equal(answer.indexed, true);
    const paths = answer.notes.map((note) => note.path);
    assert.ok(paths.includes(`projects/a/${from}.md`), "its line was there throughout");
    assert.equal(paths.includes("projects/m/03.md"), false, "and one the last page gave is not given again");
  }
});

test("rules that change while others are let in are not answered from the index", { skip }, async () => {
  // The tables following the new rules by then or not: the reader was judged by the old ones.
  for (const [audience, settled] of [["member", true], ["member", false], ["guest", true]]) {
    const ws = scattered(120, (n) => `needle ${n}\n`);
    ws.rows.putRules({ ...RULES, folders: [] }, "guest");
    const matcher = compileGrep("needle");
    const answer = await ws.index.grep({
      plan: planGrep("needle"), matcher, judge: judgeFor(ws.rows, { scope: "team", groups: [] }), folder: "", limit: 500, maxBytes: 1 << 24, maxLines: 500,
      yieldTo: async () => {
        ws.rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, folders: [] }, audience);
        if (settled) ws.settle();
      },
    });
    matcher.release();
    assert.equal(answer, null, `${audience}, ${settled}`);
  }
});

test("a search the index cannot narrow waits in line, and is judged again after; any other does not wait", { skip }, async () => {
  const ws = scattered(30, (n) => `needle ${n}\n`);
  const store = { ...ws.store, grepIndex: ws.index, grepIndexServes: true, grepConcurrencyEnabled: true };
  const judge = judgeFor(ws.rows, { scope: "team", groups: [] });
  let settled = 0;
  const settle = async () => ((settled += 1), judge);
  const end = await lineFull(store);
  assert.equal((await grepHere(store, judge, { pattern: "needle" }, { settle })).indexed, true, "answered while the line is full");
  assert.equal((await grepHere(store, judge, { pattern: "n", folder: "projects" }, { settle })).indexed, true, "a folder is not the whole workspace");
  assert.equal(settled, 0);
  let answer = null;
  const waiting = grepHere(store, judge, { pattern: "ne" }, { settle }).then((given) => (answer = given));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(answer, null, "still in line");
  end();
  await waiting;
  assert.equal(answer.indexed, true);
  assert.equal(settled, 1, "judged by what holds once its turn came");
  assert.equal((await takeWideGrepTurn(store)).waitedMs, 0, "and its place given back");
});

test("where the index stands aside, the reader is judged again before today's grep answers", { skip }, async () => {
  const ws = scattered(10, (n) => `needle ${n}\n`);
  const aside = { grep: async () => null };
  const judge = judgeFor(ws.rows, { scope: "team", groups: [] });
  const store = { ...ws.store, grepIndex: aside, grepIndexServes: true, grepConcurrencyEnabled: false };
  const none = { ...judge, clearance: null };
  assert.deepEqual(await grepHere(store, judge, { pattern: "needle" }, { settle: async () => none }), { served: false });
  assert.deepEqual(await grepHere(store, judge, { pattern: "needle" }, { settle: async () => null }), { served: false, behind: true });
});

test("a grep before the first build makes nothing: today's grep answers, and the build is the alarm's", { skip }, async () => {
  const ws = workspace();
  ws.row(1, "projects/a.md");
  ws.text(1, "needle\n");
  const answer = await page(ws, "team", { pattern: "needle" });
  assert.equal(answer.indexed, undefined);
  assert.equal(answer.notes.length, 1);
  assert.deepEqual(ws.sql.exec("SELECT name FROM sqlite_master WHERE name LIKE 'ws\\_grep%' ESCAPE '\\'").toArray(), []);
});

test("a log that grows at its end and is cut at its start keeps its parts in its own places", { skip }, async () => {
  const ws = workspace();
  const block = (n) => `block ${n} ${"lorem ipsum dolor ".repeat(500)}\n`;
  for (const n of [1, 2]) ws.row(n, `projects/log-${n}.md`);
  ws.text(2, "the neighbour's needle\n");
  for (let n = 0; n < 40; n += 1) {
    ws.text(1, [n, n + 1, n + 2, n + 3].map(block).join(""));
    ws.settle();
    ws.text(1, [n + 1, n + 2, n + 3].map(block).join(""));
    ws.settle();
  }
  const { parts } = ws.sql.exec("SELECT parts FROM ws_grep_notes WHERE path = 'projects/log-1.md'").toArray()[0];
  assert.ok(Math.max(...slotsOf(parts)) <= 4, `slots ${slotsOf(parts)}`);
  assert.deepEqual((await page(ws, "team", { pattern: "block 42 " })).notes.map(({ path }) => path), ["projects/log-1.md"]);
});

test("a note the index cannot hold is read whole, and holds back none after it", { skip }, async () => {
  const ws = workspace();
  const long = (word) => `${"x".repeat(2 * 1024 * 1024)} ${word}\n`;
  ["projects/a.md", "projects/b.md", "projects/secret/c.md"].forEach((path, n) => ws.row(n + 1, path));
  ws.text(1, long("needle"));
  ws.text(2, "needle\n");
  ws.text(3, long("needle"));
  const { log } = console;
  const said = [];
  console.log = (line) => said.push(line);
  try {
    ws.settle();
  } finally {
    console.log = log;
  }
  assert.equal(said.length, 2);
  assert.doesNotMatch(said.join(""), /needle|projects/);
  assert.equal(ws.index.catchUp(), 0);
  const paths = async (scope, ask) => {
    const answer = await page(ws, scope, ask);
    assert.equal(answer.indexed, true);
    assert.equal(answer.encrypted, 0);
    return answer.notes.map(({ path }) => path);
  };
  for (const pattern of ["needle", "ne"]) {
    assert.deepEqual(await paths("team", { pattern }), ["projects/a.md", "projects/b.md"], pattern);
    assert.deepEqual(await paths("private", { pattern, folder: "projects" }), ["projects/a.md", "projects/b.md", "projects/secret/c.md"], pattern);
  }
  ws.text(1, "short now\n");
  ws.settle();
  assert.deepEqual(await paths("team", { pattern: "needle" }), ["projects/b.md"]);
  assert.deepEqual(await paths("team", { pattern: "short now" }), ["projects/a.md"]);
});

test("changed rules are read a page at a time, and no grep is answered by half of them", { skip }, async () => {
  const ws = workspace();
  for (let n = 0; n < 1200; n += 1) {
    ws.row(n, `projects/${n}.md`);
    ws.text(n, `needle ${n}\n`);
  }
  ws.settle();
  ws.rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, folders: [{ prefix: "projects", visibility: "private" }] });
  let calls = 0;
  while (ws.index.catchUp({ rows: 1, bytes: 1 }) > 0 && ws.sql.exec("SELECT value FROM ws_grep_meta WHERE name = 'judging'").toArray().length > 0) {
    calls += 1;
    assert.equal((await page(ws, "team", { pattern: "needle" })).indexed, undefined, "today's grep, by the new rules");
    assert.deepEqual((await page(ws, "team", { pattern: "needle" })).notes, []);
  }
  assert.equal(calls, 2);
  ws.settle();
  assert.deepEqual((await page(ws, "team", { pattern: "needle" })).notes, []);
  assert.equal((await page(ws, "private", { pattern: "needle 77" })).indexed, true);
});

test("bytes that are not text match as the text they are read as", { skip }, async () => {
  const ws = workspace();
  ws.row(1, "projects/odd.md");
  ws.text(1, new Uint8Array([...new TextEncoder().encode("abc"), 0xff, ...new TextEncoder().encode("def tail\n")]));
  ws.settle();
  for (const ask of [{ pattern: "abc.def", regex: true }, { pattern: "abc\ufffddef" }, { pattern: "tail" }]) {
    const answer = await page(ws, "team", ask);
    assert.equal(answer.indexed, true);
    assert.deepEqual(answer.notes, (await page(ws, "team", ask, { index: false })).notes);
    assert.equal(answer.notes.length, 1, ask.pattern);
  }
});
