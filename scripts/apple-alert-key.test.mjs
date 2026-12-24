import assert from "node:assert/strict";
import test from "node:test";
import { QUERY, check, readAnswer } from "../.github/scripts/apple-alert-key.mjs";

const BUNDLE = "app.example.phone";
const held = (...rows) => ({ data: { app: { byId: { iosAppCredentials: rows } } } });
const row = (bundleIdentifier, pushKey) => ({ appleAppIdentifier: { bundleIdentifier }, pushKey });

test("yes only for a key on the released app", () => {
  assert.equal(readAnswer(held(row(BUNDLE, { id: "made-up" })), BUNDLE).ok, true);
  assert.equal(readAnswer(held(row(BUNDLE, null)), BUNDLE).ok, false);
  assert.equal(readAnswer(held(row(`${BUNDLE}.extension`, { id: "made-up" }), row(BUNDLE, null)), BUNDLE).ok, false);
  assert.equal(readAnswer(held(), BUNDLE).ok, false);
});

test("a refusal or an answer of another shape is never a yes, and never repeats Expo's words", () => {
  for (const answer of [null, {}, { errors: [{ message: "secret-looking words" }], ...held(row(BUNDLE, { id: "made-up" })) }]) {
    const { ok, says } = readAnswer(answer, BUNDLE);
    assert.equal(ok, false);
    assert.doesNotMatch(says, /secret-looking/);
  }
});

test("it reads, never asks for the key itself, and prints nothing that names the app", async () => {
  assert.doesNotMatch(QUERY, /mutation|keyP8|keyIdentifier/);
  const calls = [];
  const answer = await check({ token: "made-up-token", appId: "made-up-app", bundle: BUNDLE, fetch: async (...args) => (calls.push(args), Response.json(held(row(BUNDLE, { id: "made-up-key" })))) });
  assert.equal(answer.ok, true);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(answer.says, /made-up|example/);
  const down = await check({ token: "made-up-token", appId: "made-up-app", bundle: BUNDLE, fetch: async () => { throw new Error("made-up-token"); } });
  assert.deepEqual(down, { ok: false, says: "Couldn't tell: Expo didn't answer." });
  assert.equal((await check({ token: "", appId: "a", bundle: BUNDLE })).ok, false);
});
