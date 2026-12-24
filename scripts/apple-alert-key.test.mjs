import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { APP, BUNDLE, QUERY, check, readAnswer } from "../.github/scripts/apple-alert-key.mjs";

const held = (...rows) => ({ data: { app: { byFullName: { iosAppCredentials: rows } } } });
const row = (bundleIdentifier, pushKey) => ({ appleAppIdentifier: { bundleIdentifier }, pushKey });
const KEY = { id: "made-up" };
const word = (answer) => readAnswer(answer).says.split(":")[0];

test("yes only for a key on the released app", () => {
  assert.equal(readAnswer(held(row(BUNDLE, KEY))).ok, true);
  assert.equal(word(held(row(`${BUNDLE}.extension`, null), row(BUNDLE, KEY))), "Yes");
});

test("no only for a null key, or a well-formed list without the released app", () => {
  for (const answer of [held(row(BUNDLE, null)), held(row(`${BUNDLE}.extension`, KEY), row(BUNDLE, null)), held(), held(row(`${BUNDLE}.extension`, KEY))]) {
    assert.equal(word(answer), "No");
    assert.equal(readAnswer(answer).ok, false);
  }
});

test("every other answer is couldn't tell, and never repeats Expo's words", () => {
  const good = held(row(BUNDLE, KEY));
  const odd = [
    null, "yes", {}, { data: { app: { byFullName: null } } },
    { errors: [{ message: "secret-looking" }], ...good }, { errors: { message: "secret-looking" }, ...good }, { errors: null, ...good },
    held(row(BUNDLE, undefined)), held(row(BUNDLE, {})), held(row(BUNDLE, { id: 7 })), held(row(BUNDLE, { id: "" })), held(row(BUNDLE, { id: " " })),
    held(null), held({ pushKey: KEY }), held(row("", KEY)), held(row(BUNDLE, KEY), null),
    held(row(BUNDLE, KEY), row(BUNDLE, null)), held(row(BUNDLE, null), row(BUNDLE, null)),
  ];
  for (const answer of odd) {
    assert.equal(word(answer), "Couldn't tell", JSON.stringify(answer));
    assert.equal(readAnswer(answer).ok, false);
    assert.doesNotMatch(readAnswer(answer).says, /secret-looking/);
  }
});

test("an answer that isn't OK is couldn't tell, whatever its body says", async () => {
  for (const status of [401, 429, 500]) {
    for (const body of [held(row(BUNDLE, KEY)), held()]) {
      assert.deepEqual(await check({ token: "made-up-token", fetch: async () => Response.json(body, { status }) }), { ok: false, says: "Couldn't tell: Expo refused the question." });
    }
  }
  for (const fails of [async () => { throw new Error("made-up-token"); }, async () => new Response("<html>")]) {
    assert.deepEqual(await check({ token: "made-up-token", fetch: fails }), { ok: false, says: "Couldn't tell: Expo didn't answer." });
  }
  assert.equal((await check({ token: "" })).says, "Couldn't tell: the Expo token is missing.");
});

test("it reads, never asks for the key itself, and names the app as the app's own settings do", async () => {
  assert.doesNotMatch(QUERY, /mutation|keyP8|keyIdentifier/);
  const calls = [];
  const answer = await check({ token: "made-up-token", fetch: async (...args) => (calls.push(args), Response.json(held(row(BUNDLE, KEY)))) });
  assert.equal(answer.ok, true);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(answer.says, /made-up|lilseyi|lc\./);
  const config = readFileSync(new URL("../apps/mobile/app.config.js", import.meta.url), "utf8");
  const [owner, slug] = APP.slice(1).split("/");
  for (const line of [`owner: "${owner}"`, `slug: "${slug}"`, BUNDLE]) assert.ok(config.includes(line), line);
});

test("the workflow runs only on main, and its log holds nothing but the masked token", () => {
  const flow = readFileSync(new URL("../.github/workflows/apple-alert-key.yml", import.meta.url), "utf8");
  assert.match(flow, /^    if: github\.ref == 'refs\/heads\/main'$/m);
  assert.deepEqual(flow.match(/\$\{\{.*?\}\}/g), ["${{ secrets.EXPO_TOKEN }}"]);
});
