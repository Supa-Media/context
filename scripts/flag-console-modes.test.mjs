/** `flag-console-modes.mjs`: only an id and its mode leave the job, and a read it cannot trust fails. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FLAG_IDS, LIMIT, modesOf, readRows, table } from "./flag-console-modes.mjs";

const row = (flagId, mode) => ({ _id: "fake_row_id", flagId, mode, updatedAt: 1234567890123, updatedBy: "fake_user_id" });

test("asks about 27 different flags", () => {
  assert.equal(FLAG_IDS.length, 27);
  assert.equal(new Set(FLAG_IDS).size, 27);
});

test("prints ids and modes and nothing else from a row", () => {
  const modes = modesOf([row("urls.clean-urls", "off"), row("other.flag", "everyone")], ["urls.clean-urls", "tex.mail-arrived"]);
  assert.deepEqual(modes, [
    { id: "urls.clean-urls", mode: "off" },
    { id: "tex.mail-arrived", mode: "no row" },
  ]);
  const out = table(modes);
  assert.doesNotMatch(out, /fake_|1234567890123|other\.flag/);
});

test("fails rather than guess a mode", () => {
  assert.throws(() => modesOf([row("a.b", "off"), row("a.b", "everyone")], ["a.b"]), /more than one row/);
  assert.throws(() => modesOf([row("a.b", "secret-value")], ["a.b"]), (error) => !error.message.includes("secret-value"));
});

test("reads the featureFlags table only", () => {
  const calls = [];
  const rows = readRows((args) => {
    calls.push(args);
    return `${JSON.stringify(row("a.b", "people"))}\n`;
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(calls, [["convex", "data", "featureFlags", "--limit", String(LIMIT), "--format", "jsonLines"]]);
});

test("a failed, unreadable or cut-short read fails without quoting it", () => {
  const failed = () => {
    throw new Error("fake_user_id");
  };
  assert.throws(() => readRows(failed), { message: "reading featureFlags failed" });
  assert.throws(() => readRows(() => "{fake_user_id"), { message: "reading featureFlags failed" });
  assert.throws(() => readRows(() => "{}\n".repeat(LIMIT)), /more rows than one read returns/);
});

test("the workflow is run by hand and only runs the script", () => {
  const workflow = readFileSync(new URL("../.github/workflows/flag-console-modes.yml", import.meta.url), "utf8");
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n\n/m);
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /run: node \.\.\/\.\.\/scripts\/flag-console-modes\.mjs\n/);
});
