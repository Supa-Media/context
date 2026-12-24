/** The day-two follow-up check's own helpers (`day-two-live.mjs`, SUPA-237). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CASES, casesFor, dayOneProblems, dayTwoProblems, localTime, phoneFor, remindersFor, run, runCase, textsToday } from "./day-two-live.mjs";

// Dec 28 and 29, 2026, 3 PM in New York (UTC-5).
const DAY1 = Date.parse("2026-12-28T20:00:00Z");
const DAY2 = DAY1 + 86_400_000;
const tex = (text, at = DAY1) => ({ id: 1, dir: "in", text, at });
const OFFER = tex("Want me to check back tomorrow on the caterer?");
const reminder = (more) => ({ path: "tex/routines/once/caterer.md", writerUserId: "u1", nextRunAt: DAY2, ...more });

test("the twelve are Mr Beast's: one offer in 9, none in 3, and a next-day text for 6 of them only", () => {
  const plans = Object.values(CASES);
  assert.equal(plans.length, 12);
  assert.equal(plans.filter((p) => p.texts === 1).length, 6);
  assert.equal(plans.filter((p) => p.offers === 1).length, 9);
  assert.equal(plans.filter((p) => p.offers === 0 && p.texts === 0).length, 3);
});

test("cases: all by default, some by name, and nothing else", () => {
  assert.deepEqual(casesFor("all"), Object.keys(CASES));
  assert.deepEqual(casesFor("later, caterer"), ["later", "caterer"]);
  assert.throws(() => casesFor("nobody"), /expected all/);
});

test("a number is fictional, the same in both runs, and its own per case and round", () => {
  const names = Object.keys(CASES);
  const phones = names.map((name) => phoneFor("pr1", "one", name));
  for (const phone of phones) assert.match(phone, /^\+1[2-9]\d{2}55501\d{2}$/);
  assert.equal(new Set(phones).size, names.length);
  assert.equal(phoneFor("pr1", "one", "caterer"), phones[0]);
  assert.notEqual(phoneFor("pr1", "two", "caterer"), phones[0]);
  assert.throws(() => phoneFor("pr1", "", "caterer"), /round/);
});

test("day one: one offer and one reminder for tomorrow's daytime pass; anything else fails", () => {
  const good = { messages: [OFFER], reminders: [reminder()], now: DAY1 };
  assert.deepEqual(dayOneProblems(CASES.caterer, good), []);
  assert.match(dayOneProblems(CASES.caterer, { ...good, messages: [OFFER, OFFER] }).join(), /2 offers/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, messages: [] }).join(), /0 offers/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [] }).join(), /0 one-off/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [reminder({ nextRunAt: DAY1 + 3_600_000 })] }).join(), /not the next day/);
  assert.match(dayOneProblems(CASES.caterer, { ...good, reminders: [reminder({ nextRunAt: DAY2 - 10 * 3_600_000 })] }).join(), /outside the daytime/);
  assert.match(dayOneProblems(CASES.declines, good).join(), /1 one-off reminders were set \(expected 0\)/);
  assert.match(dayOneProblems(CASES.flour, { ...good, reminders: [] }).join(), /1 offers/);
});

test("day one: daytime is the person's own", () => {
  // 9 AM in New York is 6 AM in Los Angeles.
  const early = { messages: [OFFER], reminders: [reminder({ nextRunAt: DAY2 - 6 * 3_600_000 })], now: DAY1 };
  assert.deepEqual(dayOneProblems(CASES.caterer, early), []);
  assert.match(dayOneProblems(CASES.recruiter, early).join(), /America\/Los_Angeles, outside/);
});

test("day two: exactly one text for a yes, from a reminder that ran today; none for the others", () => {
  const ran = [reminder({ lastRunAt: DAY2, nextRunAt: null })];
  const good = { messages: [OFFER, tex("How did the caterer go?", DAY2)], reminders: ran, now: DAY2 };
  assert.deepEqual(dayTwoProblems(CASES.caterer, good), []);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [OFFER] }).join(), /0 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [...good.messages, tex("Again?", DAY2 + 3_600_000)] }).join(), /2 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [reminder()] }).join(), /has not run/);
  assert.deepEqual(dayTwoProblems(CASES.silent, { messages: [OFFER], reminders: [], now: DAY2 }), []);
  assert.match(dayTwoProblems(CASES.silent, { ...good, reminders: [] }).join(), /1 texts/);
  assert.match(dayTwoProblems(CASES.sorted, { ...good, reminders: [] }).join(), /1 texts/);
});

test("bubbles sent together are one text, and yesterday's don't count", () => {
  assert.equal(textsToday([OFFER, tex("a", DAY2), tex("b", DAY2 + 5_000)], DAY2).length, 1);
});

test("reminders are this person's one-offs only", () => {
  const rows = [reminder(), reminder({ writerUserId: "u2" }), reminder({ path: "tex/routines/daily/x.md" })];
  assert.equal(remindersFor(["note", ...rows.map((r) => JSON.stringify(r))].join("\n"), "u1").length, 1);
});

test("local time reads the day and hour in the zone", () => {
  assert.deepEqual(localTime(DAY1), { day: "2026-12-28", hour: 15 });
  assert.deepEqual(localTime(Date.parse("2026-12-29T05:30:00Z")), { day: "2026-12-29", hour: 0 });
});

test("it runs on a preview only, and names the cases that failed", async () => {
  await assert.rejects(runCase({ MODE: "day1" }, "caterer"));
  await assert.rejects(run({}), /mode/);
  const quiet = { log: () => {} };
  await run({ MODE: "day1" }, quiet, async () => true);
  await assert.rejects(run({ MODE: "day2" }, quiet, async (_, name) => name !== "silent"), /1 of 12 failed \(silent\)/);
});

/** The shell of day-two-preview.yml's "Read the preview's texting Worker origin" step, dedented. */
function originStep() {
  const text = readFileSync(new URL("../.github/workflows/day-two-preview.yml", import.meta.url), "utf8");
  const step = text.indexOf("- name: Read the preview's texting Worker origin");
  assert.notEqual(step, -1, "the step must exist");
  const at = text.indexOf("run: |", step);
  assert.notEqual(at, -1, "the step must have a run block");
  const lines = text.slice(text.indexOf("\n", at) + 1).split("\n");
  const indent = lines[0].length - lines[0].trimStart().length;
  const body = [];
  for (const line of lines) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

/** That step run with a stub `curl`: `answer` is Cloudflare's body, or "fails" for a read that errors. Every value is fake. */
function readOrigin(pr, answer) {
  const dir = mkdtempSync(join(tmpdir(), "day-two-"));
  try {
    const curl = join(dir, "curl");
    writeFileSync(curl, '#!/usr/bin/env bash\ntouch "$CALLED"\n[ "$ANSWER" = "fails" ] && exit 22\nprintf "%s" "$ANSWER"\n');
    chmodSync(curl, 0o755);
    // CI's runner has the real jq; a machine without one gets a stand-in for the one filter this step uses.
    if (spawnSync("jq", ["--version"]).error) {
      const jq = join(dir, "jq");
      writeFileSync(jq, `#!${process.execPath}\nprocess.stdout.write((JSON.parse(require("node:fs").readFileSync(0, "utf8") || "null")?.result?.subdomain ?? "") + "\\n");\n`);
      chmodSync(jq, 0o755);
    }
    const [out, called] = [join(dir, "env"), join(dir, "called")];
    writeFileSync(out, "");
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, PR: pr, ANSWER: answer, CALLED: called, GITHUB_ENV: out, CLOUDFLARE_API_TOKEN: "fake-token", CLOUDFLARE_ACCOUNT_ID: "fake-account" };
    const ran = spawnSync("bash", ["-e", "-c", originStep()], { env, encoding: "utf8" });
    return { status: ran.status, log: ran.stdout, env: readFileSync(out, "utf8"), asked: existsSync(called) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("day-two-preview.yml names that pull request's preview, and masks the subdomain before anything else prints", () => {
  const ran = readOrigin("12", JSON.stringify({ result: { subdomain: "fake-sub" } }));
  assert.equal(ran.status, 0);
  assert.equal(ran.log, "::add-mask::fake-sub\n");
  assert.equal(ran.env, "PREVIEW_NAME=pr12\nPREVIEW_AGENT_ORIGIN=https://context-agent-pr12.fake-sub.workers.dev\n");
});

test("day-two-preview.yml stops on a bad pull request number before asking, and on no subdomain or a failed read", () => {
  for (const pr of ["", "0", "12; echo x", "main"]) {
    const ran = readOrigin(pr, "{}");
    assert.deepEqual([ran.status, ran.asked, ran.env], [1, false, ""], pr);
  }
  for (const answer of [JSON.stringify({ result: null }), "fails"]) {
    const ran = readOrigin("12", answer);
    assert.notEqual(ran.status, 0);
    assert.equal(ran.env, "");
  }
});
