/** The day-two follow-up check's own helpers (`day-two-live.mjs`, SUPA-237). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CASES, casesFor, dayOneProblems, dayTwoProblems, dayTwoTiming, localTime, phoneFor, remindersFor, run, runCase, textsToday } from "./day-two-live.mjs";

// Dec 28 and 29, 2026, 3 PM in New York (UTC-5), and the night of the 29th, 9:30 PM.
const DAY1 = Date.parse("2026-12-28T20:00:00Z");
const DAY2 = DAY1 + 86_400_000;
const NIGHT2 = DAY2 + 6.5 * 3_600_000;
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

test("cases: all or some, by name only, since each costs money", () => {
  assert.deepEqual(casesFor("all"), Object.keys(CASES));
  assert.deepEqual(casesFor("later, caterer"), ["later", "caterer"]);
  assert.throws(() => casesFor("nobody"), /expected all/);
  for (const none of ["", " , ", undefined]) assert.throws(() => casesFor(none), /name them/);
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
  const ran = [reminder({ lastRunAt: DAY2 - 5_000, lastOutcome: "answered", nextRunAt: null })];
  const good = { messages: [OFFER, tex("How did the caterer go?", DAY2)], reminders: ran, now: DAY2 };
  assert.deepEqual(dayTwoProblems(CASES.caterer, good), []);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [OFFER] }).join(), /0 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [...good.messages, tex("Again?", DAY2 + 3_600_000)] }).join(), /2 texts/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [reminder()] }).join(), /has not run/);
  for (const lastOutcome of ["failed", "skipped", "no_chat", undefined]) assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [{ ...ran[0], lastOutcome }] }).join(), /ran but ended/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [{ ...ran[0], lastRunAt: DAY2 - 86_400_000 }] }).join(), /did not run today/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [{ ...ran[0], lastRunAt: DAY2 - 3 * 3_600_000 }] }).join(), /did not come from the reminder/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, reminders: [] }).join(), /0 one-off reminders exist/);
  assert.match(dayTwoProblems(CASES.caterer, { ...good, messages: [tex("How did it go?", NIGHT2)] }).join(), /outside the daytime/);
  // The same follow-up a minute later is a second text, and the same words are a repeat however close.
  const again = (ms) => dayTwoProblems(CASES.caterer, { ...good, messages: [...good.messages, tex("How did the caterer go?", DAY2 + ms)] }).join();
  assert.match(again(60_000), /2 texts/);
  assert.match(again(1_000), /same words came twice/);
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

test("day two is judged on the day after sign-up, once no daytime text can still come", () => {
  assert.equal(dayTwoTiming(DAY1, NIGHT2), null);
  for (const early of [DAY1, DAY2, NIGHT2 - 3_600_000]) assert.match(dayTwoTiming(DAY1, early), /day2 runs on 2026-12-29 from 21:00/);
  assert.match(dayTwoTiming(DAY1, NIGHT2 + 3 * 3_600_000), /it is 2026-12-30, 0:00/);
  assert.match(dayTwoTiming(DAY1, NIGHT2 + 86_400_000), /it is 2026-12-30/);
  assert.match(dayTwoTiming(DAY1, NIGHT2, "America/Los_Angeles"), /Los_Angeles/);
  assert.match(dayTwoTiming(undefined, NIGHT2), /could not be read/);
});

const PREVIEW = { APP_ENV: "preview", PREVIEW_NAME: "pr1", PREVIEW_AGENT_ORIGIN: "https://context-agent-pr1.fake.workers.dev", CONVEX_DEPLOY_KEY: "preview:fake-team:fake-project|fake-secret", ROUND: "one" };

/** One case against a made-up preview: `offer` is what Tex adds to its answer, `thread` what day two reads. */
function play(name, { mode = "day1", at = DAY1, linked = mode === "day2", linkedAt = DAY1, offer = "", reminders = [], thread = [] } = {}) {
  const phone = phoneFor("pr1", "one", name);
  const did = [];
  const lines = [];
  let messages = [...thread];
  const chat = {
    thread: async () => ({ messages, typing: false }),
    table: (table) => (table === "phoneLinks" ? (linked ? JSON.stringify({ phone, userId: "u1", linkedAt }) : "") : reminders.map((row) => JSON.stringify(row)).join("\n")),
  };
  const live = {
    chatFor: () => chat,
    admit: () => did.push("admit"),
    signUp: async () => (did.push("signUp"), { userId: "u1" }),
    wait: async () => {},
    settle: async () => messages,
    say: async (_, __, words) => {
      did.push(words);
      return (messages = [...messages, { id: 1, dir: "out", text: words, at }, tex(did.length === 3 && offer ? offer : "OK.", at)]);
    },
  };
  const env = { ...PREVIEW, MODE: mode };
  return { did, lines, ran: runCase(env, name, { log: (line) => lines.push(line), now: () => at, live }) };
}

test("day one: a yes is said only after an offer, and a miss fails the run", async () => {
  const good = play("caterer", { offer: OFFER.text, reminders: [reminder()] });
  await good.ran;
  assert.deepEqual(good.did.slice(0, 2), ["admit", "signUp"]);
  assert.equal(good.did.at(-1), CASES.caterer.answer);
  assert.match(good.lines.at(-1), /^PASS/);
  const none = play("caterer");
  await assert.rejects(none.ran, /caterer: failed/);
  assert.ok(!none.did.includes(CASES.caterer.answer));
  assert.ok(none.lines.some((line) => /FAIL 0 offers/.test(line)));
  const sorted = play("sorted", { offer: OFFER.text });
  await sorted.ran;
  assert.equal(sorted.did.at(-1), CASES.sorted.after);
});

test("day one: a used round, or night time, stops before anyone is signed up", async () => {
  for (const [how, why] of [[{ linked: true }, /already signed up/], [{ at: NIGHT2 }, /not daytime/]]) {
    const { ran, did } = play("caterer", how);
    await assert.rejects(ran, why);
    assert.deepEqual(did, []);
  }
});

test("day two: needs the sign-up and the right night, so an empty thread can't pass at the wrong time", async () => {
  await assert.rejects(play("silent", { mode: "day2", at: NIGHT2, linked: false }).ran, /never signed up/);
  for (const at of [DAY2, NIGHT2 + 3 * 3_600_000, NIGHT2 + 86_400_000]) await assert.rejects(play("silent", { mode: "day2", at }).ran, /day2 runs on/);
  await play("silent", { mode: "day2", at: NIGHT2 }).ran;
  await assert.rejects(play("silent", { mode: "day2", at: NIGHT2, thread: [tex("Any news?", DAY2)] }).ran, /silent: failed/);
  const ran = [reminder({ lastRunAt: DAY2 - 5_000, lastOutcome: "answered", nextRunAt: null })];
  await play("caterer", { mode: "day2", at: NIGHT2, reminders: ran, thread: [tex("How did the caterer go?", DAY2)] }).ran;
});

test("it runs on a preview only, and names the cases that failed", async () => {
  const staging = { APP_ENV: "staging", STAGING_CONVEX_DEPLOYMENT: "fake", CONVEX_DEPLOY_KEY: "fake", GITHUB_ACTIONS: "false", ROUND: "one", MODE: "day1" };
  await assert.rejects(runCase(staging, "caterer"), /preview only/);
  await assert.rejects(run({}), /mode/);
  const quiet = { log: () => {} };
  await run({ MODE: "day1", CASES: "all" }, quiet, async () => true);
  await assert.rejects(run({ MODE: "day2", CASES: "all" }, quiet, async (_, name) => name !== "silent"), /1 of 12 failed \(silent\)/);
});

test("a key that is not a preview key stops both runs before anything is reached", async () => {
  const reached = [];
  const live = { chatFor: () => (reached.push("chat"), assert.fail("reached the preview")), admit: () => reached.push("admit") };
  for (const CONVEX_DEPLOY_KEY of ["prod:fake-one|fake-secret", "dev:fake-one|fake-secret", "fake-secret", "", undefined]) {
    for (const MODE of ["day1", "day2"]) await assert.rejects(runCase({ ...PREVIEW, MODE, CONVEX_DEPLOY_KEY }, "caterer", { log: () => {}, live }), /must be a preview deploy key/);
  }
  assert.deepEqual(reached, []);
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
