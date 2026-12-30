/**
 * Word search finds a note by its file name, by another form of a word, and puts running records below the notes
 * they mention (the search revamp, 2026-11-04). Against real FTS5 (`node:sqlite`), as `searchD1.test.mjs` is.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `projectNote` leaving the file name out of `headings`        → "a note is found by its file name" fails
 *   `wordTerm` asking the word alone                             → "another form of a word" fails
 *   the typing expression without the last word's prefix        → "still typing" fails
 *   `wordForms` letting a three-letter root stand ("this")       → "a short root never stands" fails
 *   `notePrior` without the any-depth log folders                → "running records rank below" fails
 *   `withForms` without its length cap                           → "a pasted paragraph" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { fieldWordCounts } from "../src/search/sharedWords.js";
import { DatabaseSync } from "node:sqlite";
import { projectNote, upsertStatements } from "../src/search/d1/project.js";
import { fileNameOf, indexName, noteName, ownName } from "../src/search/noteName.js";
import { mergeHits, searchParams, searchSql, toMatchExpression, toRelaxedMatchExpression, toTypingMatchExpression } from "../src/search/d1/query.js";
import { wordForms } from "../src/search/d1/wordForms.js";
import { LOG_PRIOR, notePrior } from "../src/search/priors.js";

function db(notes) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE notes (path TEXT PRIMARY KEY, version TEXT NOT NULL, visibility TEXT NOT NULL, title TEXT, uploaded TEXT, chunks INTEGER NOT NULL, indexed_at TEXT NOT NULL)`);
  for (const table of ["notes_private_fts", "notes_team_fts"]) {
    sqlite.exec(`CREATE VIRTUAL TABLE ${table} USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`);
  }
  for (const [path, content] of Object.entries(notes)) {
    for (const { sql, params } of upsertStatements(path, projectNote(path, { version: "v1", visibility: "team", content }))) sqlite.prepare(sql).run(...params);
  }
  return sqlite;
}

function found(sqlite, match) {
  if (match === null) return [];
  return mergeHits(sqlite.prepare(searchSql("notes_team_fts")).all(...searchParams(match))).map((hit) => hit.path);
}

const NOTES = {
  "projects/llc-formation.md": "# Setting up the company\n\nArticles filed with the state.",
  "areas/team/weekly.md": "# Weekly\n\nThe meeting is on Mondays and we planned the agenda.",
  "resources/stories.md": "# Reading\n\nA story about a running river.",
};

test("a note is found by its file name, whatever its first heading says", () => {
  const sqlite = db(NOTES);
  assert.deepEqual(found(sqlite, toMatchExpression("llc formation")), ["projects/llc-formation.md"]);
  assert.equal(fileNameOf("a/b/plan.page.md"), "plan");
  assert.equal(fileNameOf("a/sketch.excalidraw.md"), "sketch");
});

test("another form of a word finds the note: meetings, planning, stories, rivers", () => {
  const sqlite = db(NOTES);
  assert.deepEqual(found(sqlite, toMatchExpression("meetings")), ["areas/team/weekly.md"]);
  assert.deepEqual(found(sqlite, toMatchExpression("planning")), ["areas/team/weekly.md"]);
  assert.deepEqual(found(sqlite, toMatchExpression("stories")), ["resources/stories.md"]);
  assert.deepEqual(found(sqlite, toMatchExpression("rivers")), ["resources/stories.md"]);
});

test("still typing: the last word matches as the start of a longer one", () => {
  const sqlite = db(NOTES);
  assert.deepEqual(found(sqlite, toTypingMatchExpression("weekly meet")), ["areas/team/weekly.md"]);
  assert.deepEqual(found(sqlite, toTypingMatchExpression("llc formati")), ["projects/llc-formation.md"]);
});

test("a short root never stands as a word of its own", () => {
  assert.equal(wordForms("this").includes("thing"), false);
  assert.equal(wordForms("news").includes("new"), false);
  assert.equal(wordForms("notes").includes("not"), false);
  assert.deepEqual(wordForms("2024"), ["2024"]);
  assert.deepEqual(wordForms("café"), ["café"]);
  assert.ok(wordForms("making").includes("make"));
  assert.ok(wordForms("running").includes("run"));
});

test("running records rank below the notes they mention", () => {
  assert.equal(notePrior("@context-lc/areas/tex-reviews/2026-11-01 goal.md"), LOG_PRIOR);
  assert.equal(notePrior("ai/setups/retired/texting-assistant/live.md"), LOG_PRIOR);
  assert.equal(notePrior("areas/team/retired-notes.md"), 1);
  assert.equal(notePrior("projects/plan.md"), 1);
});

test("a pasted paragraph asks its words as written, inside what the object takes", () => {
  const paragraph = Array.from({ length: 120 }, (_, index) => `meetings${index} planning`).join(" ");
  for (const build of [toMatchExpression, toTypingMatchExpression, toRelaxedMatchExpression]) {
    const expression = build(paragraph);
    assert.ok(expression.length <= 4096, `${build.name} ${expression.length}`);
  }
  assert.equal(toMatchExpression('NEAR(a b)').includes("NEAR("), false);
});

// The any-word retry leaves out the words that only say how a question is asked, while one word is not one of them:
// any of the words is a match, so "the" alone matched nearly every chunk and the workspace object ranked its whole
// table (production, 2026-12-09: most of a search's p95 in the largest workspaces).
// Sabotage record (temporary local edits, reverted): `toRelaxedMatchExpression` asks every word again -> the first
// two assertions fail; it asks the content words even for a question of filler alone -> "what is this" fails.
test("the any-word retry asks a question's content words, not its filler", () => {
  const relaxed = toRelaxedMatchExpression("how do i run the benchmarks");
  for (const filler of ['"how"', '"do"', '"i"', '"the"', '"the"*']) assert.equal(relaxed.includes(filler), false, `${filler} in ${relaxed}`);
  assert.ok(relaxed.includes('"run"') && relaxed.includes('"benchmarks"'), relaxed);
  // A question of filler alone still asks its words: they are all it has.
  assert.ok(toRelaxedMatchExpression("what is this").includes('"what"'));

  const sqlite = db({
    ...NOTES,
    "resources/benchmarks.md": "# Benchmarks\n\nHow to run them: pnpm bench.",
    "inbox/filler.md": "# Inbox\n\nThe one that is how it was.",
  });
  const any = found(sqlite, toRelaxedMatchExpression("how do i run the benchmarks"));
  assert.equal(any.includes("inbox/filler.md"), false, "a note holding only filler is no match");
  assert.ok(any.includes("resources/benchmarks.md"));
  // Still a superset of the strict half: a note holding every word holds every content word.
  for (const path of found(sqlite, toTypingMatchExpression("run the benchmarks"))) assert.ok(found(sqlite, toRelaxedMatchExpression("run the benchmarks")).includes(path), path);
});

test("a note goes by its folder's name and its file's; a workspace's front page by its file's alone", () => {
  assert.equal(noteName("projects/instant-pages/about.md"), "instant-pages about");
  assert.equal(noteName("areas/bible-study/README.md"), "bible-study README");
  assert.equal(noteName("projects/instant-pages/brief.md"), "instant-pages brief");
  assert.equal(ownName("projects/instant-pages/about.md"), "instant-pages");
  assert.equal(ownName("projects/instant-pages/brief.md"), "brief");
  assert.equal(ownName("@wedding/index.md"), "index");
  assert.equal(noteName("index.md"), "index");
  assert.equal(noteName("@wedding/index.md"), "index");
  const about = { version: "1", visibility: "team", content: "# Reopen saved pages safely\n\nwords" };
  const headings = (options) => projectNote("projects/instant-pages/about.md", about, options).chunks[0].headings.split("\n")[0];
  assert.equal(headings({ folderNames: true }), "instant-pages about");
  // The search database moves a note by its path alone (`follow.js`), so a private folder's name must never be in its rows.
  assert.equal(headings(), "about");
});

test("the word index files a note under every folder above it but the top one", () => {
  assert.equal(indexName("areas/health/bible-study/luke/luke-4.md"), "health bible-study luke luke-4");
  assert.equal(indexName("projects/instant-pages/about.md"), "instant-pages about", "the top folder sorts, it does not name");
  assert.equal(indexName("projects/plan.md"), "projects plan");
  assert.equal(indexName("index.md"), "index");
  assert.equal(indexName("@wedding/areas/venue/quotes/barn.md"), "venue quotes barn", "a workspace is not a folder");
  // The scale across workspaces counts the same words the index matched.
  assert.equal(fieldWordCounts({ path: "areas/reading-group/luke/untitled.md" }, ["reading", "luke"]).name.tf.reading, 1);
});
