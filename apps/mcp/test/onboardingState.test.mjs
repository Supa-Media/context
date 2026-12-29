/**
 * A person's own onboarding state for their Tex's Nudge (`controlPlane/mailHealth.js` `readOnboardingState`, the
 * `/gateway/tex-onboarding-state` route): only codes and booleans pass, anything else from the control plane is dropped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createMailHealthMethods } from "../src/controlPlane/mailHealth.js";

const methods = (answer) => {
  const asked = [];
  return { asked, ...createMailHealthMethods({ post: async (path, body) => (asked.push({ path, body }), answer) }) };
};

test("the owner's state passes as a rung and booleans, asked with their own token and workspace", async () => {
  const m = methods({ state: { rung: "c", has: { email: true, calendar: false }, aiApp: false } });
  assert.deepEqual(await m.readOnboardingState("token_a", "ws_1"), { rung: "c", has: { email: true, calendar: false }, aiApp: false });
  assert.deepEqual(m.asked, [{ path: "/gateway/tex-onboarding-state", body: { accessToken: "token_a", expectedWorkspaceId: "ws_1" } }]);
});

test("anything else is dropped: a null state, an unknown rung, a non-boolean or odd key", async () => {
  assert.equal(await methods({ state: null }).readOnboardingState("t", "w"), null);
  assert.equal(await methods(null).readOnboardingState("t", "w"), null);
  assert.deepEqual(await methods({ state: { rung: "z", has: { email: "yes", "Bad Key": true, logins: true } } }).readOnboardingState("t", "w"), { rung: null, has: { logins: true }, aiApp: null });
});

test("an AI app is connected or not only on a plain yes or no: an older control plane or an odd word is null", async () => {
  const read = async (extra) => (await methods({ state: { rung: "a", has: {}, ...extra } }).readOnboardingState("t", "w")).aiApp;
  assert.equal(await read({ aiApp: true }), true);
  assert.equal(await read({ aiApp: false }), false);
  for (const extra of [{}, { aiApp: null }, { aiApp: "false" }, { aiApp: 0 }]) assert.equal(await read(extra), null);
});
