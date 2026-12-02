/**
 * A line of `activity.md` that two concurrent writes spliced together (Dec 1 UI audit; the cause is fixed in
 * `activity/record.js`) is not read back as an entry, so it stops drawing as "Undated" garbled words and the next
 * write leaves it out of the file.
 *
 * ## Sabotage record
 *
 * Reverting `decodeEntry` to accept any string `at` fails both tests: the spliced line reads back and is written again.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { nextFile, parseFile } from "../../../packages/shared/src/activity.cjs";

const line = (at, path) =>
  `- **12:00** @ada's Claude revised \`${path}\` <!--ctx {"at":"${at}","kind":"revised","paths":["${path}"],"n":1,"vis":"team","by":"@ada","via":"Claude","note":null}-->`;

// The shape found in a production file: another line's words inside the time, and a time with digits from two.
const SPLICED_WORDS = line(`4** @ada's Claude revised \`inbox/b.md\`2026-12-01T19:24:32.180Z`, "inbox/a.md");
const SPLICED_DIGITS = line("2026-12-02T03:17:31.28781Z", "inbox/c.md");
const WHOLE = line("2026-12-01T19:20:00.000Z", "inbox/d.md");

const file = (lines) =>
  ["# Activity", "", "<!-- BEGIN CONTEXT ACTIVITY -->", "## Tuesday 1 December 2026", "", ...lines, "<!-- END CONTEXT ACTIVITY -->", ""].join("\n");

test("a spliced line is not an entry; a whole one is", () => {
  const entries = parseFile(file([SPLICED_WORDS, SPLICED_DIGITS, WHOLE]));
  assert.deepEqual(
    entries.map((entry) => entry.paths[0]),
    ["inbox/d.md"],
  );
});

test("the next write leaves the spliced lines out of the file", () => {
  const next = nextFile(file([SPLICED_WORDS, SPLICED_DIGITS, WHOLE]), {
    action: "create_note",
    paths: ["inbox/e.md"],
    details: {},
    at: "2026-12-01T20:00:00.000Z",
    actor: { name: "@ada", client: "Claude" },
  });
  assert.ok(next, "the write is recorded");
  assert.ok(!next.text.includes("inbox/a.md") && !next.text.includes("inbox/c.md"), "spliced lines are gone");
  assert.ok(!next.text.includes("Undated"));
  assert.ok(next.text.includes("inbox/d.md") && next.text.includes("inbox/e.md"));
});
