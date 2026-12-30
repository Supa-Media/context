/**
 * The path prior (`src/search/priors.js`): archived and log material ranks
 * below a live note with the same evidence, meetings and ordinary notes do
 * not, a workspace prefix is read through, and a search-probe note is never
 * an answer.
 *
 * Production, 2026-11-03: "2027 plan objectives owners" put an archived chat
 * log first and the plan's own overview eleventh; "gym weights" showed
 * archived iMessage months and a search-probe note.
 *
 * Sabotage record (temporary local edits, reverted):
 *   the activity log not demoted             → "the activity log is a log, in any workspace…" fails
 *   archive folders not demoted              → "an archived note is demoted, whatever its name" fails
 *   the inbox communication list ignored     → "an inbox communication folder is a log" fails
 *   a bot's run notes not demoted            → "a bot's runs, sessions and reviews are logs…" fails
 *   the `@name/` prefix not stripped         → "a workspace prefix is read through" fails
 *   meetings demoted with the logs           → "meetings are not logs" fails
 *   meetings weighed as unfiled Inbox notes  → "meetings are not logs" fails
 *   `isSearchProbe` always false             → "a search-probe note is never an answer" fails
 *   `searchesArchive` always true            → "regular search leaves archive out" fails
 *   `searchesArchive` always false           → "a search inside the archive is the archive's own" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { LOG_PRIOR, isArchived, isSearchProbe, leftOutOfSearch, notePrior, searchesArchive } from "../src/search/priors.js";
import { dropProbes } from "../src/search/stages.js";
import { mergeHits } from "../src/search/meaning/serve.js";
import { DEFAULT_RANKING } from "../src/search/ranking.js";

test("archived material ranks below an ordinary note", () => {
  assert.equal(notePrior("archive/chat-history/2026-10.md"), LOG_PRIOR);
  assert.equal(notePrior("4-archive/old-plan.md"), LOG_PRIOR);
  assert.equal(notePrior("Archive/notes/x.md"), LOG_PRIOR);
  assert.equal(notePrior("projects/plan/overview.md"), 1);
  assert.ok(LOG_PRIOR < 1);
});

test("an archive-like name that is not the archive is an ordinary note", () => {
  assert.equal(notePrior("old-archive/x.md"), 1);
  assert.equal(notePrior("resources/archive-2024/x.md"), 1);
});

test("the inbox's communication folders are logs; the rest of the inbox is not", () => {
  for (const folder of ["sessions", "imessage", "email", "google-chat", "calendar"]) {
    assert.equal(notePrior(`inbox/${folder}/2026-10.md`), LOG_PRIOR, folder);
  }
  // Case-insensitive, and the inbox may carry its sort number.
  assert.equal(notePrior("0-Inbox/Email/2026-10.md"), LOG_PRIOR);
  // A note the person wrote in the inbox, or another inbox folder, is not a log: it takes the Inbox's own weight,
  // whatever a draft sets it to.
  for (const inboxPrior of [1, 0.8]) {
    const ranking = { ...DEFAULT_RANKING, inboxPrior };
    assert.equal(notePrior("inbox/bench/single-4.md", ranking), inboxPrior);
    assert.equal(notePrior("inbox/contacts/alice.md", ranking), inboxPrior);
    assert.equal(notePrior("inbox/notes.md", ranking), inboxPrior);
    assert.equal(notePrior("inbox/email/2026-10.md", ranking), LOG_PRIOR);
  }
});

test("Tex's log folders are logs; Tex's living notes are not", () => {
  for (const folder of ["heartbeat", "dreams", "housekeeping", "handbacks", "attention", "transcripts"]) {
    assert.equal(notePrior(`tex/${folder}/2026-10-30.md`), LOG_PRIOR, folder);
  }
  assert.equal(notePrior("tex/about-me.md"), 1);
  assert.equal(notePrior("tex/routines/morning.md"), 1);
});

test("a bot's runs, sessions and reviews are logs; its card, rules and mail are not", () => {
  for (const folder of ["helpers", "sessions", "reviews"]) {
    assert.equal(notePrior(`bots/ada/forge/${folder}/2026-12-24-run-16.md`), LOG_PRIOR, folder);
    assert.equal(notePrior(`@wedding/bots/ada/forge/${folder}/x.md`), LOG_PRIOR, folder);
    assert.equal(notePrior(`bots/forge/${folder}/x.md`), LOG_PRIOR, folder);
  }
  assert.equal(notePrior("bots/ada/forge/about.md"), 1);
  assert.equal(notePrior("bots/ada/forge/rules.md"), 1);
  assert.equal(notePrior("bots/helpers.md"), 1);
  // A bot named "Reviews": its own card, rules and mail are still not logs, and its runs still are.
  for (const own of ["about.md", "rules.md", "mail/grace.md"]) assert.equal(notePrior(`bots/ada/reviews/${own}`), 1, own);
  assert.equal(notePrior("bots/ada/reviews/sessions/x.md"), LOG_PRIOR);
  assert.equal(notePrior("bots/ada/forge/mail/grace.md"), 1);
  assert.equal(notePrior("projects/helpers/sessions/plan/x.md"), 1);
});

test("meetings are not logs", () => {
  assert.equal(notePrior("inbox/meetings/2026-10-30 standup.md"), 1);
  // Nor are they unfiled captures, whatever weight a draft gives the rest of the Inbox.
  assert.equal(notePrior("Inbox/Meetings/2026-10-30 standup.md", { ...DEFAULT_RANKING, inboxPrior: 0.5 }), 1);
  assert.equal(notePrior("projects/meetings/kickoff.md"), 1);
});

test("a workspace prefix is read through before deciding", () => {
  assert.equal(notePrior("@wedding/archive/old.md"), LOG_PRIOR);
  assert.equal(notePrior("@wedding/inbox/email/x.md"), LOG_PRIOR);
  assert.equal(notePrior("@wedding/tex/heartbeat/x.md"), LOG_PRIOR);
  assert.equal(notePrior("@wedding/vendors/caterer.md"), 1);
  // A note's own name starting with @ does not make a prefix.
  assert.equal(notePrior("projects/@ideas/x.md"), 1);
});

/**
 * The prior is also in the single-workspace fusion (`mergeHits`), so an
 * archived note with the same words and meaning as a live one places below it.
 */
test("mergeHits: an archived note places below a live one with the same evidence", () => {
  const words = [{ key: "archive/old-plan.md" }, { key: "projects/plan.md" }];
  const meaning = [{ path: "projects/plan.md", score: 0.6 }, { path: "archive/old-plan.md", score: 0.6 }];
  assert.deepEqual(mergeHits(words, meaning).map((entry) => entry.key), ["projects/plan.md", "archive/old-plan.md"]);
});

test("mergeHits: the prior reorders and never drops; a log with no other match still shows", () => {
  assert.deepEqual(mergeHits([{ key: "archive/only.md" }], []).map((entry) => entry.key), ["archive/only.md"]);
});

test("a non-path is an ordinary note, never a throw", () => {
  assert.equal(notePrior(undefined), 1);
  assert.equal(notePrior(null), 1);
  assert.equal(notePrior(""), 1);
});

test("a search-probe note is never an answer, whatever its workspace", () => {
  assert.equal(isSearchProbe("search-probes/gym-weights.md"), true);
  assert.equal(isSearchProbe("@bench/search-probes/gym-weights.md"), true);
  assert.equal(isSearchProbe("inbox/search-probes/x.md"), true);
  assert.equal(isSearchProbe("projects/search-probes-notes.md"), false);
  assert.equal(isSearchProbe("projects/gym/weights.md"), false);
  assert.equal(isSearchProbe(undefined), false);
});

test("the activity log is a log, in any workspace; a note named like it in a folder is not", () => {
  assert.equal(notePrior("activity.md"), LOG_PRIOR);
  assert.equal(notePrior("@supa/activity.md"), LOG_PRIOR);
  assert.equal(notePrior("projects/launch/activity.md"), 1);
});

test("regular search leaves archive out, in any workspace", () => {
  assert.equal(isArchived("archive/chat-history/2026-10.md"), true);
  assert.equal(isArchived("@nora/4-archive/old-plan.md"), true);
  assert.equal(isArchived("projects/archive-plan.md"), false);
  assert.equal(leftOutOfSearch("@supa/archive/projects/tex/notes.md"), true);
  assert.equal(leftOutOfSearch("products/tex/overview.md"), false);
  const found = { hits: [{ key: "archive/old.md" }, { key: "projects/live.md" }], matchCount: 2 };
  assert.deepEqual(dropProbes(found).hits.map((hit) => hit.key), ["projects/live.md"]);
  assert.equal(dropProbes(found).matchCount, 1);
});

test("a search inside the archive is the archive's own", () => {
  assert.equal(searchesArchive("archive"), true);
  assert.equal(searchesArchive("archive/projects/"), true);
  assert.equal(searchesArchive("4-archive/"), true);
  assert.equal(searchesArchive("projects/"), false);
  assert.equal(searchesArchive(""), false);
  assert.equal(leftOutOfSearch("archive/old.md", "archive/"), false);
  assert.equal(leftOutOfSearch("search-probes/x.md", "archive/"), true);
  const found = { hits: [{ key: "archive/old.md" }], matchCount: 1 };
  assert.deepEqual(dropProbes(found, "key", "archive").hits.map((hit) => hit.key), ["archive/old.md"]);
});
