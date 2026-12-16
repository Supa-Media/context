/**
 * `tex_dev` forwarded to Tex's Worker (`src/http/texDevForward.js`): since the clean split (2026-11-29) the Lab and its
 * drafts are Tex's, and the gateway hands each call over the `TEXTING` binding with the connection's own grant token.
 *
 * Sabotage: let `args.grantToken` reach the call and "a caller cannot hand another grant's token" fails; drop the shape
 * check and "an answer that is not a tool result" fails; attach the tool to everyone in `http/routing.js` and "only a
 * connection that edits @context-lc" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createTexDevForward, TEX_DEV_UNREACHABLE, TEX_DEV_WHO, toolTexDev } from "../src/http/texDevForward.js";
import { attachLinkCalls } from "../src/http/routing.js";

const SESSION = { accessToken: "cat_dev_own_grant_000000", workspaceId: "wsDev" };
const RESULT = { content: [{ type: "text", text: "{\"drafts\":[]}" }] };
const textOf = (result) => result.content.map((part) => part.text).join("");

function worker(answer = RESULT) {
  const calls = [];
  return { calls, TEXTING: { async texDev(body) { calls.push(body); if (answer instanceof Error) throw answer; return answer; } } };
}

test("a call goes to Tex's Worker whole, with the connection's own grant token", async () => {
  const w = worker();
  const texDev = createTexDevForward({ env: { TEXTING: w.TEXTING }, session: SESSION });
  assert.deepEqual(await texDev("list", { draft: "v1" }), RESULT);
  assert.deepEqual(w.calls, [{ grantToken: SESSION.accessToken, action: "list", args: { draft: "v1" } }]);
});

test("on: staging goes to staging Tex with the same grant, on taken off; elsewhere as it came", async () => {
  const prod = worker();
  const staging = worker({ content: [{ type: "text", text: "staging" }] });
  const texDev = createTexDevForward({ env: { TEXTING: prod.TEXTING, TEXTING_STAGING: staging.TEXTING }, session: SESSION });
  assert.equal(textOf(await texDev("test_chat", { on: "Staging", op: "list", grantToken: "cat_someone_else" })), "staging");
  assert.deepEqual(staging.calls, [{ grantToken: SESSION.accessToken, action: "test_chat", args: { op: "list", grantToken: "cat_someone_else" } }]);
  await texDev("chats", { on: "production" });
  assert.deepEqual(prod.calls, [{ grantToken: SESSION.accessToken, action: "chats", args: { on: "production" } }]);
  // Where staging is not bound (staging's and a preview's own gateway), the call goes to TEXTING as it came.
  const only = worker();
  await createTexDevForward({ env: { TEXTING: only.TEXTING }, session: SESSION })("chats", { on: "staging" });
  assert.deepEqual(only.calls[0].args, { on: "staging" });
});

test("a caller cannot hand another grant's token", async () => {
  const w = worker();
  const texDev = createTexDevForward({ env: { TEXTING: w.TEXTING }, session: SESSION });
  await texDev("test_chat", { op: "note_run", grantToken: "cat_someone_else" });
  assert.equal(w.calls[0].grantToken, SESSION.accessToken);
});

test("no binding, a failed call, or an answer that is not a tool result each answer one tool error", async () => {
  const none = await createTexDevForward({ env: {}, session: SESSION })("list");
  assert.equal(none.isError, true);
  assert.equal(textOf(none), TEX_DEV_UNREACHABLE);
  for (const answer of [new Error("down"), null, { status: "ok" }, "text"]) {
    const out = await createTexDevForward({ env: { TEXTING: worker(answer).TEXTING }, session: SESSION })("list");
    assert.equal(out.isError, true, JSON.stringify(answer));
    assert.equal(textOf(out), TEX_DEV_UNREACHABLE);
  }
});

test("the dispatch case refuses a connection it was not given to, and calls the one it was", async () => {
  const refused = await toolTexDev({}, { action: "list" });
  assert.equal(refused.isError, true);
  assert.equal(textOf(refused), TEX_DEV_WHO);
  const seen = [];
  const store = { texDev: async (action, args) => (seen.push([action, args]), RESULT) };
  assert.deepEqual(await toolTexDev(store, { action: "guide" }), RESULT);
  assert.deepEqual(seen, [["guide", {}]]);
});

test("only a connection that edits @context-lc is given tex_dev", async () => {
  const plane = new Proxy({}, { get: () => async () => null });
  const member = { ...SESSION, workspaces: [{ workspaceId: "wsDev", slug: "dev", kind: "personal", role: "owner" }] };
  const store = {};
  attachLinkCalls(store, member, plane, {});
  assert.equal(typeof store.texDev, "undefined");

  const w = worker();
  const editor = { ...member, workspaces: [...member.workspaces, { workspaceId: "wsLc", slug: "context-lc", kind: "shared", role: "editor" }] };
  const staff = {};
  attachLinkCalls(staff, editor, plane, { TEXTING: w.TEXTING });
  assert.deepEqual(await toolTexDev(staff, { action: "guide", args: {} }), RESULT);
  assert.deepEqual(w.calls, [{ grantToken: SESSION.accessToken, action: "guide", args: {} }]);
});
