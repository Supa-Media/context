/**
 * The staging text sign-up check's own helpers (`staging-text-signup-live.mjs`).
 *
 * Sabotage record (temporary local edits, reverted):
 * 0. `run` without its preview-only check: "the check runs on a preview only" fails (Bug Basher, 2026-12-09).
 * 1. `freshPhone` dropping the 555-01 exchange: "a fresh number is always a fictional 555-01XX one" fails.
 * 2. `linkFor` matching any row: "a link is found by its own number only" fails.
 * 3. A `log` line carrying `link.userId`: "nothing printed names an account" fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { channelFor, freshPhone, linkFor, persona } from "./staging-text-signup-live.mjs";

test("a fresh number is always a fictional 555-01XX one", () => {
  for (const [area, line] of [[200, 0], [999, 99], [415, 7]]) {
    const picks = [area, line];
    const phone = freshPhone(() => picks.shift());
    assert.match(phone, /^\+1[2-9]\d{2}55501\d{2}$/);
  }
  for (let i = 0; i < 200; i++) assert.match(freshPhone(), /^\+1[2-9]\d{2}55501\d{2}$/);
});

test("a run's name and handle are plain lowercase words", () => {
  const who = persona();
  assert.match(who.name, /^Sam [A-Z][a-z]{5}$/);
  assert.match(who.handle, /^signup[a-z]{6}$/);
});

test("a link is found by its own number only, and a channel by its own account", () => {
  const lines = [
    "Fetching rows...",
    JSON.stringify({ phone: "+12125550101", userId: "u1", via: "text" }),
    JSON.stringify({ phone: "+12125550102", userId: "u2" }),
    "not json {",
  ].join("\n");
  assert.equal(linkFor(lines, "+12125550102")?.userId, "u2");
  assert.equal(linkFor(lines, "+12125550199"), null);
  const channels = [JSON.stringify({ userId: "u1", channel: "direct" }), JSON.stringify({ userId: "u2", channel: "tex", ref: "x" })].join("\n");
  assert.deepEqual(channelFor(channels, "u2"), { userId: "u2", channel: "tex", ref: "x" });
  assert.equal(channelFor(channels, "u3"), null);
});

test("nothing printed names an account, a key or Tex's words", () => {
  const source = readFileSync(new URL("./staging-text-signup-live.mjs", import.meta.url), "utf8");
  const logged = source.match(/log\(`[^`]*`\)|log\("[^"]*"\)/g) ?? [];
  assert.ok(logged.length >= 5);
  for (const line of logged) assert.doesNotMatch(line, /userId|DEPLOY_KEY|replies|thread|\$\{phone\}|\$\{who/);
});

test("the check runs on a preview only: staging Tex sets nobody up since 2026-12-07", async () => {
  const { run } = await import("./staging-text-signup-live.mjs");
  for (const env of [{ APP_ENV: "staging", STAGING_CONVEX_DEPLOYMENT: "fake-name-123", CONVEX_DEPLOY_KEY: "fake" }, {}]) {
    await assert.rejects(run(env, { log: () => {} }), /run on a preview/);
  }
  await assert.rejects(run({ APP_ENV: "preview", PREVIEW_NAME: "staging", CONVEX_DEPLOY_KEY: "fake" }, { log: () => {} }), /PREVIEW_NAME must be pr<N>/);
});

// Sabotage (Bug Basher, 2026-12-09, reverted): `exportProblem` ignoring the userId match fails this test.
test("the usage export must leave the run's test user out", async () => {
  const { exportProblem } = await import("./staging-text-signup-live.mjs");
  assert.equal(exportProblem({ signups: [{ userId: "u2", channel: "tex" }] }, "u1"), null);
  assert.match(exportProblem({ signups: [{ userId: "u1", channel: "tex" }] }, "u1"), /test user's sign-up is in the usage export/);
  assert.match(exportProblem({}, "u1"), /no sign-ups list/);
});

// Sabotage (2026-12-24, reverted): `sourceProblem` ignoring `ref`, and `runSources` not throwing, each fail a test below.
test("a first text's sign-up is held to its channel, its ref and its name", async () => {
  const { SOURCE_CASES, sourceProblem } = await import("./staging-text-signup-live.mjs");
  assert.equal(SOURCE_CASES.x.text("Sam"), "Hey Tex, found you on X. My name is Sam");
  const x = { ref: "x", name: "Sam" };
  assert.equal(sourceProblem({ channel: "tex", ref: "x", name: "Sam" }, x), null);
  assert.equal(sourceProblem({ channel: "tex", name: "Sam" }, { ref: null, name: "Sam" }), null);
  assert.match(sourceProblem({ channel: "tex", name: "Sam" }, x), /expected ref x, got none/);
  assert.match(sourceProblem({ channel: "tex", ref: "x", name: "Sam" }, { ref: null, name: "Sam" }), /expected ref none, got x/);
  assert.match(sourceProblem({ channel: "other", ref: "x", name: "Sam" }, x), /expected channel tex/);
  assert.match(sourceProblem({ channel: "tex", ref: "x", name: "X" }, x), /saved name/);
});

test("one failed first text fails the run, and the others still report", async () => {
  const { SOURCE_CASES, runSources } = await import("./staging-text-signup-live.mjs");
  const env = { APP_ENV: "preview", PREVIEW_NAME: "pr1", PREVIEW_AGENT_ORIGIN: "https://context-agent-pr1.fake.workers.dev", CONVEX_DEPLOY_KEY: "preview:fake-team:fake-project|fake-secret" };
  const ran = [];
  const lines = [];
  const one = async (label) => {
    ran.push(label);
    if (label === "edited") throw new Error("private words");
  };
  await assert.rejects(runSources(env, { log: (line) => lines.push(line) }, one), /1 of 7 failed \(edited\)/);
  assert.deepEqual(ran, Object.keys(SOURCE_CASES));
  assert.doesNotMatch(lines.join("\n"), /private words/);
  await runSources(env, { log: () => {} }, async () => {});
});

// Sabotage (2026-12-24, reverted): `nameReadBy` without its link check fails this test, as it did live (#1582).
test("a name counts as read when the account is made in the first turn, or a username is on offer", async () => {
  const { nameReadBy } = await import("./staging-text-signup-live.mjs");
  const phone = "+12125550101";
  const link = JSON.stringify({ phone, userId: "u1" });
  assert.equal(nameReadBy(link, "", phone), true);
  assert.equal(nameReadBy("", JSON.stringify({ phone, step: "handle", name: "Sam" }), phone), true);
  assert.equal(nameReadBy("", JSON.stringify({ phone, step: "name" }), phone), false);
  assert.equal(nameReadBy("", JSON.stringify({ phone: "+12125550102", step: "handle", name: "Sam" }), phone), false);
});
