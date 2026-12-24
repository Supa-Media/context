/** The first-five live check's own helpers (`first-five-live.mjs`, SUPA-334). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FIRST_FIVE, firstFiveProblems, helloFrom, runAllFirstFive, runFirstFive, threadLines } from "./first-five-live.mjs";
import { SCENARIOS, scenariosFor } from "./staging-about-you-live.mjs";

const HELLO = helloFrom("Sam");
const LINK = "https://preview.example/signin/abc123";
const thread = (...rows) => rows.map(([dir, text], i) => ({ id: i + 1, dir, text }));

test("one link and an answer to each group passes; a second link, a silence or the apology fails", () => {
  const good = thread(["out", HELLO], ["in", "Welcome"], ["in", LINK], ["out", "Q"], ["in", "A"]);
  const want = { links: 1, groups: [[HELLO], ["Q"]] };
  assert.deepEqual(firstFiveProblems(good, want), []);
  assert.match(firstFiveProblems([...good, { id: 9, dir: "in", text: LINK }], want).join(), /2 sign-in links/);
  assert.match(firstFiveProblems(good.slice(0, 4), want).join(), /group 2/);
  assert.match(firstFiveProblems([...good, { id: 9, dir: "in", text: "Sorry, I didn't manage an answer to that one." }], want).join(), /apology/);
});

test("the thread prints only when asked, and never a link", () => {
  const rows = thread(["out", HELLO], ["in", `See ${LINK}`], ["in", "Go to https://a.example/x/abc123"]);
  assert.deepEqual(threadLines({}, "hello", "+12125550123", rows, new Map()), []);
  const lines = threadLines({ PRINT_TEX_TEXTS: "1" }, "hello", "+12125550123", rows, new Map([[2, 4000]]));
  assert.equal(lines.length, 3);
  assert.match(lines[1], /4s tex: \(a sign-in link, withheld\)/);
  assert.doesNotMatch(lines.join("\n"), /abc123|example/);
});

test("each scenario is offered by the preview workflow, runs on a preview only, and is not part of all", async () => {
  const text = readFileSync(new URL("../.github/workflows/about-you-preview.yml", import.meta.url), "utf8");
  for (const name of [...Object.keys(FIRST_FIVE), "first-five"]) {
    assert.match(text, new RegExp(`options: \\[[^\\]]*\\b${name}\\b`));
    assert.ok(!scenariosFor("all").includes(name));
  }
  await assert.rejects(runFirstFive({}, "hello"));
});

test("first-five runs every scenario and names the ones that failed", async () => {
  const ran = [];
  await runAllFirstFive({}, { log: () => {} }, async (_, name) => ran.push(name) > 0);
  assert.deepEqual(ran, Object.keys(FIRST_FIVE));
  await assert.rejects(runAllFirstFive({}, { log: () => {} }, async (_, name) => name !== "again"), /1 of 8 failed \(again\)/);
});

test("side by side, no two scenarios sign up with the same name", () => {
  const names = Object.values(FIRST_FIVE).map(({ who }) => who);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.every(Boolean));
});

test("the -now scenarios send the about-you check's own texts, one at a time", () => {
  assert.deepEqual(FIRST_FIVE["gmail-now"].later(), SCENARIOS.gmail.map((words) => [words]));
  assert.deepEqual(FIRST_FIVE["skip-now"].later(), SCENARIOS.skip.map((words) => [words]));
  assert.deepEqual(FIRST_FIVE["decline-now"].later(), SCENARIOS.decline.map((words) => [words]));
});
