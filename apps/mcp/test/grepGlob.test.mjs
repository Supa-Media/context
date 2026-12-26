/**
 * `search` with `grep` and `glob` (`src/tools/grepNotes.js`, `src/search/grep.js`; Dev, 2026-12-13): every line
 * holding a text, and every note path matching a pattern, in one workspace, through the same visible listing as
 * `list_notes`.
 *
 * Sabotage record (temporary local edits, reverted, 2026-12-13):
 *   `selectedKeys` listing without `canSee` (`listAllNoteKeys`)  → "a team reader never sees a private note's lines" fails.
 *   `isEncryptedNote` skip removed                              → "an encrypted note is never quoted" fails.
 *   `shownPath` never marking                                   → "a group chat's grep and glob mark a private note" fails.
 *   `selectedKeys` listing `store` instead of `namesOf(store)`  → "grep and glob list names from the tree" fails.
 *   `ws.grep` judging no row (`judge.sees` → true)              → "in the object, a team reader never sees a private note" fails.
 *   `GREP_BYTES_PER_CALL` check removed in `grepHere`           → "in the object, a call stops past its bytes" fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { callToolForSession } from "../src/tools/session.js";
import { PRIVATE_HIT_LABEL } from "../src/tools/search.js";
import { TEXTS_GROUP_CLIENT_ID } from "../src/machines/reach.js";
import { compileGlob, compileGrep, matchingLines } from "../src/search/grep.js";
import { GREP_NOTES_PER_CALL } from "../src/tools/grepNotes.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const require = createRequire(import.meta.url);
const { translateSearch } = require("../../../packages/shared/src/texContract/v2SearchFetch.cjs");

function workspaceStore(notes, rules, extra = {}) {
  const files = new Map(Object.entries(notes));
  const store = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()].filter((key) => !prefix || key.startsWith(prefix)).sort().map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
    ...extra,
  };
  return withPrivacyAuthority(withServedTree(store), { rules });
}

const NOTES = {
  "projects/kiln/status.md": "# Kiln\n\nNext firing: Sunday.\nTODO(sam): order cones\n",
  "projects/garden/status.md": "# Garden\n\nTODO: compost\n",
  "projects/garden/plan.md": "# Plan\n\nNothing to do here.\n",
  "private/diary.md": "# Diary\n\nTODO(sam): the secret part\n",
  "archive/old/status.md": "# Old\n\nTODO: from last year\n",
  "notes/locked.md": "---\ncontext_encryption: v1\n---\nTODO hidden\n",
};
const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const call = (args, scope = "private", notes = NOTES, extra = {}, client = "some-client") =>
  callToolForSession({ name: "search_notes", arguments: args }, workspaceStore(notes, RULES, extra), { scope, workspaceId: "ws-own", actorClientId: client });
const text = (result) => result.content.map((part) => part.text).join("\n");

test("grep and glob list names from the tree, not the bucket's keys", async () => {
  // In a keyed workspace the bucket lists notes by id; only the tree has their names (`search/shards/listing.js`).
  const named = workspaceStore(NOTES, RULES);
  const tree = { list: named.list.bind(named) };
  named.list = async () => ({ objects: [{ key: "notes/0b5e.md", size: 10, etag: "e" }], truncated: false });
  withServedTree(named, tree);
  const run = (args) => callToolForSession({ name: "search_notes", arguments: args }, named, { scope: "private", workspaceId: "ws-own", actorClientId: "c" });
  assert.match(text(await run({ grep: "order cones", prefix: "projects/kiln" })), /projects\/kiln\/status\.md/);
  assert.match(text(await run({ glob: "projects/*/status.md" })), /^2 notes match/);
});

test("grep finds every line holding the text, with line numbers, case ignored", async () => {
  const out = text(await call({ grep: "todo(sam)" }));
  assert.match(out, /projects\/kiln\/status\.md\n {2}4: TODO\(sam\): order cones/, out);
  assert.match(out, /private\/diary\.md\n {2}3: TODO\(sam\): the secret part/, out);
  assert.doesNotMatch(out, /compost/, out);
});

test("grep with case: true matches case exactly", async () => {
  const out = text(await call({ grep: "todo", case: true }));
  assert.match(out, /^\(no lines match/, out);
});

test("grep with regex, narrowed by files", async () => {
  const out = text(await call({ grep: "^TODO\\b[^(]", regex: true, files: "projects/**" }));
  assert.match(out, /projects\/garden\/status\.md\n {2}3: TODO: compost/, out);
  assert.doesNotMatch(out, /kiln|diary/, out);
});

test("a team reader never sees a private note's lines", async () => {
  const out = text(await call({ grep: "TODO" }, "team"));
  assert.match(out, /projects\/kiln\/status\.md/, out);
  assert.doesNotMatch(out, /diary|secret/, out);
  assert.match(out, /of 3 notes/, `the count is of the notes this reader can see: ${out}`);
});

test("a group chat's grep and glob mark a private note, and no other client's do", async () => {
  const marked = new RegExp(`private/diary\\.md\\n {4}\\(${PRIVATE_HIT_LABEL}\\)`);
  assert.match(text(await call({ grep: "TODO(sam)" }, "private", NOTES, {}, TEXTS_GROUP_CLIENT_ID)), marked);
  assert.match(text(await call({ glob: "diary.md" }, "private", NOTES, {}, TEXTS_GROUP_CLIENT_ID)), new RegExp(`\\(${PRIVATE_HIT_LABEL}\\)`));
  const kiln = text(await call({ grep: "order cones" }, "private", NOTES, {}, TEXTS_GROUP_CLIENT_ID));
  assert.doesNotMatch(kiln, new RegExp(PRIVATE_HIT_LABEL), "a team note is not marked");
  assert.doesNotMatch(text(await call({ grep: "TODO(sam)" })), new RegExp(PRIVATE_HIT_LABEL));
});

test("the archive is left out unless asked for", async () => {
  assert.doesNotMatch(text(await call({ grep: "TODO" })), /archive\//);
  assert.match(text(await call({ grep: "TODO", prefix: "archive/" })), /archive\/old\/status\.md/);
  assert.match(text(await call({ glob: "archive/**/*.md" })), /archive\/old\/status\.md/);
});

test("an encrypted note is never quoted", async () => {
  const out = text(await call({ grep: "hidden" }));
  assert.doesNotMatch(out, /TODO hidden/, out);
  assert.match(out, /1 encrypted note was not searched/, out);
});

test("a regex runs in linear time, and lookaround, backreferences and broken ones are refused", async () => {
  for (const pattern of ["(a+)+$", "(\\w*x?)*", "(a|aa){2,}"]) {
    assert.equal((await call({ grep: pattern, regex: true })).isError, undefined, pattern);
  }
  for (const pattern of ["(x)\\1", "(?<=a)b", "a(?!b)"]) {
    assert.equal((await call({ grep: pattern, regex: true })).isError, true, pattern);
  }
  const started = Date.now();
  const matcher = compileGrep("(a+)+$", { regex: true });
  assert.deepEqual(matcher.lines(`${"a".repeat(200_000)}b\naaa`), [{ index: 1, column: 0 }]);
  matcher.release();
  assert.ok(Date.now() - started < 2_000, "no backtracking blowup");
  assert.equal((await call({ grep: "([a-z]+)-[0-9]+", regex: true })).isError, undefined);
  assert.match(text(await call({ grep: "(unclosed", regex: true })), /not a valid regex/);
});

test("grep goes on from a cursor when one call cannot read every note", async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`log/day-${String(i).padStart(2, "0")}.md`, `# Day ${i}\n\nneedle ${i}\n`]));
  const first = text(await call({ grep: "needle", limit: 10 }, "private", many));
  assert.match(first, /^10 matching lines/, first);
  const next = /cursor: ("[^"]+")\]/.exec(first);
  assert.ok(next, first);
  const second = text(await call({ grep: "needle", limit: 50, cursor: JSON.parse(next[1]) }, "private", many));
  assert.match(second, /^20 matching lines/, second);
  assert.match(second, /log\/day-29\.md/);
  assert.doesNotMatch(second, /log\/day-00\.md/);
});

test("the gateway's partial grep with no match yet says it is not a final answer", async () => {
  const many = Object.fromEntries(Array.from({ length: GREP_NOTES_PER_CALL + 3 }, (_, i) => [`log/day-${String(i).padStart(3, "0")}.md`, `# Day ${i}\n`]));
  const out = text(await call({ grep: "needle" }, "private", many));
  const said = /^\(no lines match "needle" yet; read (\d+) of (\d+) notes, (\d+) not read, so this is not a final answer\)/.exec(out);
  assert.ok(said, out);
  assert.equal(Number(said[2]), GREP_NOTES_PER_CALL + 3);
  assert.equal(Number(said[1]) + Number(said[3]), GREP_NOTES_PER_CALL + 3);
  assert.match(out, new RegExp(`\\[more: ${said[3]} notes not read yet`), out);
});

test("the note that reaches the limit gives all its lines, so a cursor never skips one", async () => {
  const notes = { "a.md": "hit 1\nhit 2\nhit 3\n", "b.md": "hit 4\n" };
  const out = text(await call({ grep: "hit", limit: 2 }, "private", notes));
  assert.match(out, /^3 matching lines/, out);
  assert.match(out, /cursor: "a\.md"\]/, out);
});

test("glob lists note paths by pattern, a name with no folder anywhere", async () => {
  const out = text(await call({ glob: "projects/**/status.md" }));
  assert.match(out, /^2 notes match/, out);
  assert.match(out, /projects\/garden\/status\.md \(\d+ bytes\)\nprojects\/kiln\/status\.md/);
  const anywhere = text(await call({ glob: "status.md" }));
  assert.match(anywhere, /^2 notes match/, `archive left out: ${anywhere}`);
  const team = text(await call({ glob: "*.md" }, "team"));
  assert.doesNotMatch(team, /diary/, team);
  assert.match(text(await call({ glob: "projects/{kiln,garden}/plan.md" })), /^1 note match/);
});

test("glob pages with a cursor", async () => {
  const out = text(await call({ glob: "**/*.md", limit: 2 }));
  assert.match(out, /, 1 to 2 shown/, out);
  assert.match(out, /cursor: 2\]/, out);
});

test("compileGlob: folders, stars and braces", () => {
  const { test: t, base } = compileGlob("projects/*/status.md");
  assert.equal(base, "projects");
  assert.equal(t("projects/kiln/status.md"), true);
  assert.equal(t("projects/kiln/deep/status.md"), false);
  assert.equal(compileGlob("**/x.md").test("x.md"), true);
  assert.equal(compileGlob("a/**/x.md").test("a/x.md"), true);
  assert.equal(compileGlob("a/**/x.md").test("a/b/c/x.md"), true);
  assert.equal(compileGlob("*.csv").test("data/sheet.csv"), true);
  assert.ok(compileGlob("a/{b").error);
});

test("matchingLines cuts a long line around its match and strips comment markers", () => {
  const long = `${"x".repeat(1_000)} needle ${"y".repeat(1_000)}`;
  const [hit] = matchingLines(long, compileGrep("needle"));
  assert.match(hit.text, /^…x+ needle y+…$/);
  assert.ok(hit.text.length < 260);
});

test("search with args { grep: true } and { glob: true } translates to search_notes with query as the pattern", () => {
  assert.deepEqual(translateSearch({ query: "TODO", args: { grep: true, regex: true, files: "projects/**" } }), {
    name: "search_notes",
    arguments: { grep: "TODO", files: "projects/**", regex: true },
    action: "grep",
  });
  assert.deepEqual(translateSearch({ query: "*.md", args: { glob: true, limit: 5 } }), { name: "search_notes", arguments: { glob: "*.md", limit: 5 }, action: "glob" });
  assert.ok(translateSearch({ query: "x", args: { glob: true, regex: true } }).error, "glob takes no regex");
});

test("the engine answers for texts of every small size, one after another (its buffers stay aligned)", () => {
  const matcher = compileGrep("x");
  try {
    for (let n = 1; n <= 64; n += 1) {
      const text = `${"a".repeat(n)}\nx${"b".repeat(n % 7)}`;
      assert.deepEqual(matcher.lines(text), [{ index: 1, column: 0 }], `size ${n}`);
    }
  } finally {
    matcher.release();
  }
});

test("orient teaches grep and glob: in how to work, in the older names, and in the tools manual", async () => {
  const { HOW_TO_WORK, inToolNames } = await import("../src/orient/howToWork.js");
  const { toolsManual } = await import("../src/orient/manual.js");
  assert.match(HOW_TO_WORK, /search with args \{ grep: true \}/);
  // SUPA-203: searches that list the whole workspace ran its object out of memory.
  assert.match(HOW_TO_WORK, /Keep every exact-text search to its folder, with prefix:/);
  assert.match(HOW_TO_WORK, /search with args \{ glob: true \}/);
  const older = inToolNames(HOW_TO_WORK, { v2: false });
  assert.match(older, /search_notes with grep: "<text>"/);
  assert.match(older, /search_notes with glob: "<pattern>"/);
  const manual = await toolsManual(null, "private");
  assert.match(manual, /## search[\s\S]*`{ grep: true }`[\s\S]*`{ glob: true }`/);
});
