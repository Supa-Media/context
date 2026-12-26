import { test } from "node:test";
import assert from "node:assert/strict";
import { band, check, posthogRow, sentryTotal } from "./error-volume-check.mjs";

const env = { SENTRY_ORG: "fixture-org", SENTRY_AUTH_TOKEN: "fixture-sentry", POSTHOG_PROJECT_ID: "12345", POSTHOG_PERSONAL_API_KEY: "fixture-posthog" };
const answers = (sentry, posthog) => async (url) => (String(url).startsWith("https://sentry.io/") ? sentry : posthog)();
const ok = (body) => () => Response.json(body);
const groups = (...totals) => ({ groups: totals.map((total) => ({ by: { outcome: "x" }, totals: { "sum(quantity)": total } })) });
async function run(sentry, posthog) {
  const lines = [];
  const code = await check(env, { fetchImpl: answers(sentry, posthog), log: (line) => lines.push(line) });
  return { code, text: lines.join("\n") };
}

test("a count is only ever a band", () => {
  assert.equal(band(0), "none");
  assert.equal(band(4_321), "under 5,000");
  assert.equal(band(100_000), "100,000 or more");
  assert.equal(band(NaN), "unknown");
});

test("dropped and over-quota errors count, and both tools are added together", async () => {
  assert.equal(sentryTotal(groups(3, 4)), 7);
  assert.equal((await run(ok(groups(4_321, 1_234)), ok({ results: [[77, 5, 2, 1, 0]] }))).code, 0);
  assert.equal((await run(ok(groups(60_000, 39_999)), ok({ results: [[1, 0, 0, 0, 0]] }))).code, 1);
});

test("an unreadable answer is never a pass", async () => {
  assert.equal(sentryTotal({}), null);
  assert.equal(sentryTotal(groups("many")), null);
  assert.equal(posthogRow({ results: [] }), null);
  assert.equal(posthogRow({ results: [[1, 0, 0, 0]] }), null);
  for (const bad of [() => new Response("fixture-body", { status: 403 }), () => { throw new Error("fixture-body"); }, ok({})]) {
    assert.equal((await run(bad, ok({ results: [[0, 0, 0, 0, 0]] }))).code, 2);
    assert.equal((await run(ok(groups(0)), bad)).code, 2);
  }
});

test("the public log holds no count, body, project or key", async () => {
  const { text } = await run(ok(groups(4_321)), ok({ results: [[777, 55, 22, 3333, 44]] }));
  const refused = await run(() => new Response("fixture-body", { status: 403 }), () => new Response("fixture-body", { status: 401 }));
  for (const hidden of ["4321", "4,321", "777", "55", "22", "44", "3333", "3,333", "12345", "fixture"]) assert.ok(!`${text}\n${refused.text}`.includes(hidden), hidden);
  assert.match(text, /read back as our source: yes/);
  assert.match(text, /Server errors in PostHog, last day: under 5,000/);
  assert.match(text, /server error read back as our source: yes/);
  assert.match(refused.text, /HTTP 403/);
});
