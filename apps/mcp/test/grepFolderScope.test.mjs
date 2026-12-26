// `search` with `grep` and `files:` lists only the folder the pattern names (SUPA-203). On 2026-12-24 many overlapping
// searches for one note each held the whole tree's rows, and @supa's object passed its memory limit and was reset.
//
// Sabotage record (temporary local edits, reverted, 2026-12-24):
//   `within` set to `folder` in `grepHere` (the code before) → "lists only that folder" fails.
//   `within` set to `base` whatever the folder is             → "the answer is the same" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { grepHere } from "../src/workspaceStore/grepHere.js";
import { compileGlob } from "../src/search/grep.js";

const PATHS = ["", "inbox/", "inbox/mail/", "inbox/mail/direct/", "inbox-old/", "projects/a/", "projects/a/b/", "projects/ab/", "projects/[x]/", "archive/", "archive/projects/a/", "team/x/"]
  .flatMap((folder) => ["about.md", "status.md", "Pos-1.md", "sheet.csv", "photo.png"].map((name) => folder + name))
  .sort();
const ROWS = PATHS.map((path, i) => ({ path, storageKey: `notes/0199a000-0000-7000-8000-${String(i).padStart(12, "0")}.md` }));
const hidden = (path) => path.startsWith("team/");
const JUDGE = { clearance: { scope: "private", names: new Set() }, parsed: { rules: [], overrides: new Map() }, sees: (row) => !hidden(row.path) };

/** A store over `ROWS` that keeps every row it handed out. */
function storeOf() {
  const listed = [];
  const filesUnder = (prefix, after, limit) => {
    const page = ROWS.filter(({ path }) => path.startsWith(prefix) && (after === null || path > after)).slice(0, limit);
    listed.push(...page.map(({ path }) => path));
    return page;
  };
  return { listed, rows: { filesUnder }, objects: { get: () => ({ body: new TextEncoder().encode("a needle here") }) } };
}

const run = async (fields) => {
  const store = storeOf();
  const answer = await grepHere(store, JUDGE, { pattern: "needle", limit: 500, ...fields }, { yieldTo: async () => {} });
  return { listed: store.listed, answer, paths: answer.notes?.map(({ path }) => path) };
};

test("a pattern that names its folder lists only that folder", async () => {
  for (const [files, folder] of [
    ["inbox/mail/direct/about.md", "inbox/mail/direct/"],
    ["/inbox/mail/direct/about.md", "inbox/mail/direct/"],
    ["inbox/mail/direct/*.md", "inbox/mail/direct/"],
    ["projects/a/**", "projects/a/"],
    ["projects/{a,ab}/about.md", "projects/"],
    ["nowhere/about.md", "nowhere/"],
  ]) {
    const { listed } = await run({ files });
    assert.deepEqual(listed, PATHS.filter((path) => path.startsWith(folder)), files);
  }
  // The narrower of the two is listed when a folder is asked as well.
  assert.deepEqual((await run({ folder: "inbox", files: "inbox/mail/direct/*.md" })).listed, PATHS.filter((path) => path.startsWith("inbox/mail/direct/")));
  assert.deepEqual((await run({ folder: "inbox/mail/direct", files: "inbox/**" })).listed, PATHS.filter((path) => path.startsWith("inbox/mail/direct/")));
});

test("the answer is the same as judging the whole folder asked against the pattern", async () => {
  const folders = ["", "inbox", "inbox/mail", "inbox/mail/direct", "projects", "projects/a", "archive", "archive/projects", "team", "nowhere"];
  const patterns = [
    undefined, "*.md", "about.md", "**", "**/about.md", "*/about.md", "in*/about.md", "inbox*/**", "inbox/*.md", "inbox/**", "inbox/**/about.md", "inbox/mail/direct/about.md",
    "/inbox/about.md", "inbox/mail/direct/pos-1.md", "inbox/ma?l/about.md", "projects/a/*", "projects/a*/about.md", "projects/{a,ab}/about.md", "projects/{a/b,ab}/*.md",
    "{inbox/mail/direct/about.md,projects/a/about.md}", "{inbox,projects/a}/about.md", "inbox/{mail/direct/about.md,about.md}", "projects/[x]/about.md",
    "projects/a/sheet.csv", "projects//about.md", "archive/**", "archive/projects/a/about.md", "team/x/about.md", "nowhere/about.md",
  ];
  let matched = 0;
  for (const folder of folders) {
    for (const files of patterns) {
      for (const cursor of [undefined, "inbox/mail/direct/about.md"]) {
        const fits = files === undefined ? () => true : compileGlob(files).test;
        const archive = folder === "archive" || folder.startsWith("archive/");
        const all = PATHS.filter((path) => path.endsWith(".md") && (folder === "" || path.startsWith(`${folder}/`)) && (archive || !path.startsWith("archive/")) && fits(path) && !hidden(path));
        const expected = cursor === undefined ? all : all.filter((path) => path > cursor);
        const { answer, paths } = await run({ folder, files, cursor });
        const said = `${folder || "(root)"} ${files} ${cursor ?? ""}`;
        assert.deepEqual(paths, expected, said);
        assert.equal(answer.total, all.length, said);
        assert.equal(answer.before, all.length - expected.length, said);
        matched += paths.length;
      }
    }
  }
  assert.ok(matched > 500, "the cases match notes, so a pass is not an empty one");
});
