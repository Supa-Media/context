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

// The incident's size, read from the logs as each file heals: a count, and nothing that names a workspace or note.
test("the rewrite that drops spliced lines logs how many, and nothing else", async () => {
  const { logSplicedDropped, splicedLineCount } = await import("../src/activity/splicedCount.js");
  const spliced = file([SPLICED_WORDS, SPLICED_DIGITS, WHOLE]);
  assert.equal(splicedLineCount(spliced), 2);
  assert.equal(splicedLineCount(file([WHOLE])), 0, "a whole file counts none");
  const logged = [];
  assert.equal(logSplicedDropped(spliced, (line) => logged.push(line)), 2);
  assert.deepEqual(logged.map((line) => JSON.parse(line)), [{ event: "activity_spliced_dropped", lines: 2 }]);
  assert.ok(!logged.join("").includes("inbox/"), "no path in the line");
  logSplicedDropped(file([WHOLE]), (line) => logged.push(line));
  assert.equal(logged.length, 1, "a whole file logs nothing");
});

test("recording a change over a spliced file logs the count once the rewrite lands", async () => {
  const { recordChange } = await import("../src/activity/record.js");
  const { ACTIVITY_PATH } = await import("../../../packages/shared/src/activity.cjs");
  const objects = new Map([[ACTIVITY_PATH, { etag: "e0", text: file([SPLICED_WORDS, SPLICED_DIGITS, WHOLE]) }]]);
  let sequence = 0;
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text } : null;
    },
    async head(key) {
      return objects.has(key) ? { etag: objects.get(key).etag } : null;
    },
    async put(key, value) {
      objects.set(key, { etag: `e${++sequence}`, text: String(value) });
      return { etag: `e${sequence}` };
    },
    async delete() {},
    async list() {
      return { objects: [], truncated: false };
    },
    actor: { userId: "u_ada", name: "@ada", client: "Claude" },
  };
  const logged = [];
  const realLog = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    await recordChange(store, "create_note", "private", ["inbox/e.md"]);
  } finally {
    console.log = realLog;
  }
  assert.ok(!objects.get(ACTIVITY_PATH).text.includes("inbox/a.md"), "the rewrite landed without the spliced lines");
  const counts = logged.filter((line) => line.includes("activity_spliced_dropped"));
  assert.deepEqual(counts.map((line) => JSON.parse(line)), [{ event: "activity_spliced_dropped", lines: 2 }]);
});
