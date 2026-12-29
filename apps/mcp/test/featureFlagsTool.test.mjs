/**
 * `feature_flags` (`src/tools/featureFlags.js`, `manage flags`): a staff member's connected AI reads or sets one of
 * Context's own flags. Who may is the control plane's to decide (`apps/convex/__tests__/flagConnections.test.ts`);
 * this is the gateway's half.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `feature_flags` dropped from `STAFF_ONLY_TOOLS`: "refused before it is routed" fails.
 * 2. The `null` answer read as allowed: "each refusal is an error in words" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { createFeatureFlagMethods } from "../src/controlPlane/featureFlags.js";
import { FLAGS_ALLOW_AT, flagAskOf, toolFeatureFlags } from "../src/tools/featureFlags.js";
import { STAFF_ONLY_TOOLS, toolDefinitions } from "../src/tools/registry.js";
import { callToolForSession } from "../src/tools/session.js";

const textOf = (result) => result.content[0].text;
const FLAG = { id: "bots.on-tex", label: "Bots on Tex", set: "default", onFor: "people", default: "people", expires: "2026-12-31", changedAt: null };
const ASK = { flag: "bots.on-tex", to: "testers", why: "ready" };

test("a call is a read without to, and a whole change with it", () => {
  assert.equal(flagAskOf({}), null);
  assert.equal(flagAskOf({ flag: "bots.on-tex" }), null);
  assert.deepEqual(flagAskOf(ASK), { flag: "bots.on-tex", to: "people", why: "ready", read: "", override: "" });
  assert.deepEqual(flagAskOf({ flag: ASK.flag, to: "everyone" }), { flag: ASK.flag, to: "everyone", why: "", read: "", override: "" });
  for (const bad of [{ to: "off", why: "x" }, { ...ASK, to: "people" }, { ...ASK, to: "toString" }, { ...ASK, to: true }]) {
    assert.equal(typeof flagAskOf(bad).error, "string", JSON.stringify(bad));
  }
});

test("each refusal is an error in words, and a bad call never reaches the control plane", async () => {
  const asked = [];
  const answering = (answer) => ({ featureFlags: async (set) => (asked.push(set), answer) });
  const said = async (answer, args = ASK) => {
    const result = await toolFeatureFlags(answering(answer), args);
    assert.equal(result.isError, true);
    return textOf(result);
  };
  assert.match(await said(null), /Context's staff, on their own AI connection/);
  const notAllowed = await said({ status: "not_allowed" });
  assert.ok(notAllowed.includes(FLAGS_ALLOW_AT));
  assert.doesNotMatch(notAllowed, /press Allow|Only the person/);
  assert.match(await said({ status: "guarded" }), /Not set: .*console.*https:/);
  assert.match(await said({ status: "refused", message: "Staff first." }), /Not set: Staff first\./);
  const before = asked.length;
  assert.match(await said({ status: "set" }, { to: "everyone" }), /Pass flag/);
  assert.equal(asked.length, before);
  // An answer that never came is not "nothing changed".
  const lost = await toolFeatureFlags({ featureFlags: async () => { throw new Error("down"); } }, ASK);
  assert.match(textOf(lost), /may or may not/);
});

test("a change says what it was and is, and a read says who each flag is on for", async () => {
  const done = await toolFeatureFlags({ featureFlags: async () => ({ status: "set", was: "off", flag: { ...FLAG, set: "people" } }) }, ASK);
  assert.notEqual(done.isError, true);
  assert.match(textOf(done), /Set, from off\.[\s\S]*bots\.on-tex \(Bots on Tex\): testers/);
  const read = { featureFlags: async (set) => (assert.equal(set, null), { status: "ok", allowed: false, flags: [FLAG, { ...FLAG, id: "mail.in-notes", set: "everyone", onFor: "off" }] }) };
  assert.match(textOf(await toolFeatureFlags(read, {})), /only read them[\s\S]*by default \(testers\)[\s\S]*everyone; the off switch holds it off/);
  const one = textOf(await toolFeatureFlags(read, { flag: "bots.on-tex" }));
  assert.ok(!one.includes("mail.in-notes"));
  assert.equal((await toolFeatureFlags(read, { flag: "no.such" })).isError, true);
});

test("sensitive flags are labeled on read and after an approved change", async () => {
  const flag = { ...FLAG, guarded: true };
  const read = await toolFeatureFlags({ featureFlags: async () => ({ status: "ok", allowed: true, flags: [flag] }) }, {});
  const done = await toolFeatureFlags({ featureFlags: async () => ({ status: "set", was: "off", flag: { ...flag, set: "people" } }) }, ASK);
  for (const result of [read, done]) {
    assert.notEqual(result.isError, true);
    assert.match(textOf(result), /bots\.on-tex .*sensitive/);
    assert.doesNotMatch(textOf(result), /only a person/);
  }
});

test("the client forwards this connection's own token, and only a known answer passes", async () => {
  const posts = [];
  const client = (parsed) => createFeatureFlagMethods({ post: async (path, body) => (posts.push([path, body]), parsed) });
  assert.equal(await client({ answer: null }).featureFlags("cat_x"), null);
  assert.deepEqual(posts.pop(), ["/gateway/flags", { accessToken: "cat_x" }]);
  await client({ answer: { status: "set" } }).featureFlags("cat_x", { flag: "a.b" });
  assert.deepEqual(posts.pop(), ["/gateway/flags", { accessToken: "cat_x", set: { flag: "a.b" } }]);
  for (const odd of [undefined, null, {}, { answer: { status: "yes" } }]) await assert.rejects(client(odd).featureFlags("cat_x"));
});

test("somebody who isn't staff is refused before it is routed, under either name", async () => {
  assert.ok(STAFF_ONLY_TOOLS.has("feature_flags"));
  assert.ok(toolDefinitions().some((tool) => tool.name === "feature_flags"));
  const session = { workspaceId: "ws_ada", role: "owner", scopes: ["context:read", "context:write", "context:private"], workspaces: [{ workspaceId: "ws_ada", slug: "ada", role: "owner", kind: "personal" }], accessToken: "cat_ada" };
  let reached = false;
  const store = { featureFlags: async () => ((reached = true), { status: "set", flag: FLAG, was: "off" }) };
  for (const call of [{ name: "feature_flags", arguments: ASK }, { name: "manage", arguments: { action: "flags", args: ASK } }]) {
    const result = await callToolForSession(call, store, session);
    assert.equal(result.isError, true, call.name);
  }
  assert.equal(reached, false);
});
