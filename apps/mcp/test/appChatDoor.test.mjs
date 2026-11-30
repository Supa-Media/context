/**
 * The Context app's chat with Tex, Context's side (`apps/mcp/src/http/appChatDoor.js`): who may ask, and what Tex's
 * Worker is handed. Tex's Worker is a stand-in `TEXTING` binding here that records each call and answers nothing of
 * its own; what that Worker does with the call is Tex's to test. Fake values only.
 *
 * Sabotage record (run 2026-11-28, each break reverted before the next):
 *   1. `appChatCaller` dropped `role === "owner"`: "refuses anyone but the owner's console" failed, the Worker asked.
 *   2. The door named another user's chat instead of the grant's own user: "nothing in the body names whose chat" failed.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { APP_CHAT_PATH, MAX_APP_CHAT_BODY, handleAppChat } from "../src/http/appChatDoor.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";

const USER = "k7m2q9x4b8n3c6v1";
const OTHER = "p1w8e3r5t2y7u4i9";
const TOKEN = "cat_ana_console_0000000000";
const OWNER = { actorClientId: "context_console", workspaceKind: "personal", role: "owner", actorUserId: USER, workspaceId: "wsA", grantId: "g1", scopes: ["read", "write"] };
Object.defineProperty(OWNER, "accessToken", { value: TOKEN, enumerable: false });

const withToken = (session, token = TOKEN) => {
  const out = { ...session };
  Object.defineProperty(out, "accessToken", { value: token, enumerable: false });
  return out;
};

/** A stand-in `TEXTING` binding: every call is kept, and it answers with a fixed body. */
function texting() {
  const calls = [];
  return {
    calls,
    binding: {
      appChat: async (call) => {
        calls.push(call);
        return { status: 200, headers: [["content-type", "application/json"]], body: JSON.stringify({ ok: true }) };
      },
    },
  };
}

const post = (body, headers = {}) => new Request(`https://gw${APP_CHAT_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("the app chat's door", () => {
  it("is the route the app's routes answer at the same path", () => {
    assert.equal(APP_ROUTES.get(APP_CHAT_PATH), handleAppChat);
  });

  it("refuses anyone but the owner's console, before Tex's Worker is asked", async () => {
    for (const session of [
      { ...OWNER, actorClientId: "context_texts" },
      { ...OWNER, workspaceKind: "shared" },
      { ...OWNER, role: "member" },
      { ...OWNER, actorUserId: undefined },
      null,
    ]) {
      const tex = texting();
      const response = await handleAppChat(post({ op: "get" }), null, session === null ? null : withToken(session), APP_CHAT_PATH, { TEXTING: tex.binding });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
      assert.deepEqual(tex.calls, []);
    }
  });

  it("takes POST only, refuses a body over the cap on its stated length, and says so with CORS", async () => {
    const tex = texting();
    const get = await handleAppChat(new Request(`https://gw${APP_CHAT_PATH}`), null, OWNER, APP_CHAT_PATH, { TEXTING: tex.binding });
    assert.equal(get.status, 405);
    const big = await handleAppChat(post("{}", { "content-length": String(MAX_APP_CHAT_BODY + 1) }), null, OWNER, APP_CHAT_PATH, { TEXTING: tex.binding });
    assert.equal(big.status, 413);
    assert.equal(big.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(tex.calls, []);
  });

  it("answers 503 without Tex's Worker, or with no grant token, and never runs the chat here", async () => {
    for (const env of [{}, { TEXTING: {} }]) {
      const response = await handleAppChat(post({ op: "get" }), null, OWNER, APP_CHAT_PATH, env);
      assert.equal(response.status, 503);
    }
    const tex = texting();
    const noToken = await handleAppChat(post({ op: "get" }), null, { ...OWNER }, APP_CHAT_PATH, { TEXTING: tex.binding });
    assert.equal(noToken.status, 503);
    assert.deepEqual(tex.calls, []);
  });

  it("hands Tex's Worker the request's own token and the grant's facts; nothing in the body names whose chat", async () => {
    const tex = texting();
    const response = await handleAppChat(post({ op: "get", workspaceId: "wsB", actorUserId: OTHER, chatId: `app:${OTHER}` }), null, OWNER, APP_CHAT_PATH, { TEXTING: tex.binding });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(tex.calls.length, 1);
    const [call] = tex.calls;
    assert.equal(call.grantToken, TOKEN);
    assert.deepEqual(call.session, { workspaceId: "wsA", workspaceKind: "personal", role: "owner", actorUserId: USER, actorClientId: "context_console", grantId: "g1", scopes: ["read", "write"] });
  });

  it("mints each call's own event id, in the shape of an app event", async () => {
    const tex = texting();
    await handleAppChat(post({ op: "send", text: "  hello  " }), null, OWNER, APP_CHAT_PATH, { TEXTING: tex.binding });
    await handleAppChat(post({ op: "send", text: "again" }), null, OWNER, APP_CHAT_PATH, { TEXTING: tex.binding });
    const [first, second] = tex.calls;
    assert.match(first.eventId, /^app:[0-9a-f]{16}$/);
    assert.match(second.eventId, /^app:[0-9a-f]{16}$/);
    assert.notEqual(first.eventId, second.eventId);
  });

  it("a Worker that cannot be reached is a 503 that names nothing it read", async () => {
    const response = await handleAppChat(post({ op: "get" }), null, OWNER, APP_CHAT_PATH, { TEXTING: { appChat: async () => { throw new Error("words from a read"); } } });
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes("words from a read"), false);
  });
});
