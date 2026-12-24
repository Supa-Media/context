// How well bots are grounded: counted from session notes and mail (`sim/grounding.mjs`), then weighed in the joined
// simulation as quality and as a builder's rework. Every bot, project and message here is made up.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { countGrounding, messagesIn, runOf } from "../sim/grounding.mjs";
import { WARM_DAYS, measure, monthOf, sampled, summaryOf, workloadOf } from "../sim/join.mjs";
import { ASSUMED, BUILDER_SEAT, GROUNDING, ORGANIZATION, POLICY_CHANGES, QUALITY, groundedAt } from "../sim/org.mjs";
import { qualityOf } from "../sim/quality.mjs";

const session = (tools, { bot = "Old Fern", helpers = 0 } = {}) => `---\nkind: bot-session\nbot: "${bot}"\n---\n\nHelpers peaked at ${helpers} of 6 running together. ${helpers} started and 0 failed.\n\n## Run\n\n${tools.map((tool) => `- Used ${tool}`).join("\n")}\n`;
const READ = "`mcp__context__fetch`: path: projects/kites/about.md";
const LESSON = "`mcp__context__write`: remembered for pos-9 in organization/positions/kite-lead/lessons/wind.md (created lesson)";
const MAIL = "`mcp__context__write`: written: inbox/mail/direct/pos-1--pos-9.md (etag x) visibility: team mail: sent (close) to everyone as old-fern";
const COMMENT = "`mcp__context__write`: written: projects/kites/about.md (etag x) visibility: team comment: replied to thread ab12 as Old Fern";

test("a run read first only if a read worked before its first write that did", () => {
  assert.deepEqual(runOf(session(["`orient`", READ, MAIL])), { bot: "old-fern", wrote: true, read: true, kept: false });
  assert.equal(runOf(session(["`orient`", MAIL, READ])).read, false, "it read after it wrote");
  assert.equal(runOf(session(["`fetch` (failed)", "`write`"])).read, false, "its read failed");
  assert.equal(runOf(session(["`write` (failed)", "`fetch`", "`write`"])).read, true, "its first write failed, so nothing was written yet");
  assert.equal(runOf(session(["`orient`", READ])).wrote, false);
  // Its helpers may have read what it did not, and nobody can see them.
  assert.equal(runOf(session(["`orient`", MAIL], { helpers: 3 })).read, null);
  assert.equal(runOf(session([READ, MAIL], { helpers: 3 })).read, true);
  assert.equal(runOf("# Kites\n\n- Used `write`"), null, "a note that is no session was counted");
});

test("a lesson or a changed note was kept; mail, a comment and a file on its own box were not", () => {
  const kept = (...tools) => runOf(session(tools)).kept;
  assert.equal(kept(MAIL, LESSON), true);
  assert.equal(kept("`mcp__context__write`: written: projects/kites/about.md (etag x) visibility: team"), true);
  assert.equal(kept(MAIL), false);
  assert.equal(kept(COMMENT), false);
  assert.equal(kept(MAIL, "`Write`: File created successfully at: /home/bot/memory/MEMORY.md"), false);
  assert.equal(kept("`write`"), null, "a session that shows no answers was judged");
});

test("a claim has evidence when its own words hold it, whoever it answers", () => {
  const said = (words, head = "[re 2027-01-04T09:00:00.000Z]") => messagesIn(`- 2027-01-04T10:00:00.000Z old-fern (Old Fern · @nora) to everyone ${head}: ${words}`).map((each) => each.proved);
  assert.deepEqual(said("Merged: https://example.com/kites/pull/12"), [true]);
  assert.deepEqual(said("shipped in #128"), [true]);
  assert.deepEqual(said("the note says \"fly only in daylight\""), [true]);
  assert.deepEqual(said("done", "[close] [used 1%]"), [false]);
  assert.deepEqual(said("answered on Monday"), [false]);
  assert.deepEqual(messagesIn("- 2027-01-04T10:00:00.000Z old-fern (Old Fern · @nora) to birch [ask]: could you look?"), [], "a question is no claim");
});

test("the counting script reads a folder, changes nothing in it, and says what it could not measure", () => {
  const folder = mkdtempSync(join(tmpdir(), "grounding-"));
  mkdirSync(join(folder, "sessions"));
  for (let i = 0; i < 5; i += 1) writeFileSync(join(folder, "sessions", `${i}.md`), session(i === 0 ? [MAIL] : [READ, i === 1 ? MAIL : LESSON]));
  const mail = "- 2027-01-04T10:00:00.000Z old-fern (Old Fern · @nora) to everyone [close]: done, see #128\n";
  writeFileSync(join(folder, "mail.md"), mail);
  const run = (...options) => execFileSync(process.execPath, [fileURLToPath(new URL("../sim/grounding.mjs", import.meta.url)), folder, ...options], { encoding: "utf8" });
  assert.match(run(), /old-fern +80% of 5 +60% of 5 +not measured \(1 seen\)/);
  assert.deepEqual(JSON.parse(run("--json")), { "old-fern": { read: 0.8, kept: 0.6, proved: null } });
  assert.equal(readFileSync(join(folder, "mail.md"), "utf8"), mail);
  assert.deepEqual(countGrounding([]), {});
});

test("a rate nobody measured takes the stated default", () => {
  assert.ok(Math.abs(groundedAt(undefined) - GROUNDING.unmeasured) < 1e-9);
  assert.ok(Math.abs(groundedAt({ read: 1, kept: null, proved: 0.4 }) - (1.4 + GROUNDING.unmeasured) / 3) < 1e-9);
  assert.equal(groundedAt(0.3), 0.3);
});

const { positions } = ORGANIZATION;
const quickDay = ({ mail, builds }) => ({
  answers: mail.map(({ to }) => ({ to, waitMs: 180_000, answered: true })), builds: builds.map(({ scope }) => ({ scope, hours: 1, finished: true })),
  pulls: 80, pullsMerged: 80, runs: 100, runsKilled: 0, tokenUsd: 100, boxUsd: 10, boxHours: 40, errors: [],
});
const measured = measure(sampled(2).map((day) => quickDay(workloadOf(monthOf({ seed: 1 }), positions, day))));
const months = (options) => [1, 2, 3].map((seed) => monthOf({ seed, measured, ...options }));

test("a specialist's change is worth its closeness times its grounding", () => {
  const worth = (factor, grounding) => qualityOf({ people: new Set(), specialists: new Map([["cto", { changed: true, factor, grounding }]]) });
  assert.equal(worth(0.5, 0.4), QUALITY.changed * 0.2);
  const quality = (options) => summaryOf(months(options), positions, measured).quality.mean;
  const usual = quality({});
  assert.ok(quality({ change: POLICY_CHANGES["well-grounded"].change }) > usual && usual > quality({ change: POLICY_CHANGES["badly-grounded"].change }));
  // One seat's own numbers move the score too.
  assert.ok(quality({ grounding: { cto: { read: 0, kept: 0, proved: 0 } } }) < usual);
});

test("a badly grounded builder does more work again, in pull requests handed to the runner and in time", () => {
  const under = (name, grounding) => {
    const runs = months({ grounding, change: name && POLICY_CHANGES[name].change });
    const builds = workloadOf(runs[0], positions, WARM_DAYS + 1).builds;
    return { ...summaryOf(runs, positions, measured), handed: builds.reduce((sum, build) => sum + build.pulls, 0), projects: runs[0].projects };
  };
  const [now, good, bad] = [null, "well-grounded", "badly-grounded"].map((name) => under(name));
  // The measured counts already hold today's rework, so today's numbers stand whatever the builder's grounding is.
  assert.ok(now.projects.every((project) => project.pulls === ASSUMED.pulls[project.scope]));
  assert.ok(under(null, { [BUILDER_SEAT]: { read: 0, kept: 0, proved: 0 } }).projects.every((project) => project.pulls === ASSUMED.pulls[project.scope]));
  assert.ok(bad.spans.month.pulls.mean > now.spans.month.pulls.mean + 50 && now.spans.month.pulls.mean > good.spans.month.pulls.mean + 50);
  assert.ok(bad.handed > good.handed, "the runner's day never sees the rework");
  assert.ok(bad.timed.building > now.timed.building && now.timed.building > good.timed.building);
});
