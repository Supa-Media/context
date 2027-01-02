/**
 * Tex's door keeps one resolved session per grant token for at most a minute (`src/http/texDoorSessions.js`, pending
 * the owner's pick in `docs/decisions/texting-assistant/tex-service.md`).
 *
 * These are the attacks on a cache that outlives a request: a revoked grant that keeps working, a refusal remembered
 * as an answer, one token answered with another's session, `/mcp` (or any client that is not Tex) reusing a session,
 * an expiry not honoured, a cache that grows without bound, a request's change to its session reaching the next, and a
 * credential kept past its request: a binding, or a token or secret riding in the session's answer.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `live` never checking `until` (no expiry)
 *     → "a revoked grant is refused once the minute is up", "a token's own expiry ends its entry sooner" fail
 *   `session` keeping a `null` answer (a refusal kept)
 *     → "a refusal is never kept" fails
 *   the key the token itself (`entries` keyed by `token`, not its hash)
 *     → "the key is the token's hash, never the token" fails (and the checks that look an entry up by hash)
 *   one key for every token (`sha256Hex("")`)
 *     → "two tokens never share a session or a binding" fails
 *   a hit handed the kept payload itself, not a copy
 *     → "each request is handed its own copy" fails
 *   `doorControlPlane` handing back the control plane as is
 *     → every check that counts a kept answer fails
 *   `session` keeping every client's answer (no `TEX_SETUP_CLIENTS` check)
 *     → "a client that is not Tex is resolved on every door call" fails
 *   `/mcp`'s route building its control plane with `doorControlPlane`
 *     → "/mcp never uses the door's kept sessions" fails
 *   the `while (entries.size > max)` eviction removed
 *     → "the cache is bounded, least recently used first" fails
 *   `revokeAnywhere` no longer forgetting the token
 *     → "a grant revoked through this gateway stops at the door at once" fails
 *   `doorControlPlane` keeping `getStorageBinding`'s answer under the token's entry
 *     → "the door answers a Tex token's second call …, and opens its binding again" and "a binding is never kept" fail
 *   `keptSession` keeping an answer with a field it does not know, whole or trimmed
 *     → "an answer with a field the door does not know is never kept" fails
 *   `keptSession` handing back a trimmed copy
 *     → "a kept session is the whole answer" and the two checks after it fail
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { DOOR_SESSION_TTL_MS, createDoorSessions, doorControlPlane, doorSessionsFor } from "../src/http/texDoorSessions.js";
import { createControlPlane } from "../src/controlPlane.js";
import { mcpControlPlane, mcpSessionsFor } from "../src/http/mcpSessions.js";
import { resolvePresentedSession } from "../src/http/presentedToken.js";
import { SessionRefusal } from "../src/session.js";
import { TOKEN as SEAT_TOKEN, payload as seatPayload } from "./texSeatRunWorld.mjs";
import { revokeAnywhere } from "../src/oauth/objectGrants.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend, sha256Hex } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-door-sessions.test";
const DEV_TOKEN = `cat_doorsess_dev_${"0".repeat(22)}`;
const EVE_TOKEN = `cat_doorsess_eve_${"1".repeat(22)}`;
const REVOKED_TOKEN = `cat_doorsess_gone_${"2".repeat(21)}`;
const LATE_TOKEN = `cat_doorsess_late_${"3".repeat(21)}`;
const CLIENT_TOKEN = `cat_doorsess_client_${"4".repeat(19)}`;
const SHORT_TOKEN = `cat_doorsess_short_${"5".repeat(20)}`;
const UNPLUGGED_TOKEN = `cat_doorsess_unplug_${"6".repeat(19)}`;
const DEV_SECRET = "DEV-DOOR-MARKER the launch is on the ninth";
const EVE_SECRET = "EVE-DOOR-MARKER her own plans";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEDS",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEDS",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

let stub;
let restoreS3;
const grants = {};
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  stub = createControlPlaneStub();
  stub.install();
  stub.serveTreesFrom(null, { s3 });
  notesOnObjects(stub, env);
  stub.addWorkspace("ws_doorsess_dev", "doorsessdev", storage("doorsess-dev"));
  stub.addWorkspace("ws_doorsess_eve", "doorsesseve", storage("doorsess-eve"));
  s3.bucketFor("doorsess-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("doorsess-dev").set("projects/secret.md", { body: `# Secret\n\n${DEV_SECRET}\n`, etag: "d1" });
  s3.bucketFor("doorsess-eve").set("index.md", { body: "# Eve", etag: "e0" });
  s3.bucketFor("doorsess-eve").set("projects/secret.md", { body: `# Mine\n\n${EVE_SECRET}\n`, etag: "e1" });
  const scopes = ["context:read", "context:write", "context:private"];
  const dev = { workspaceId: "ws_doorsess_dev", role: "owner", userId: "user_doorsess_dev", scopes, clientId: "context_texts" };
  grants.dev = await stub.addGrant({ ...dev, accessToken: DEV_TOKEN });
  grants.eve = await stub.addGrant({ workspaceId: "ws_doorsess_eve", role: "owner", userId: "user_doorsess_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_routines" });
  grants.revoked = await stub.addGrant({ ...dev, accessToken: REVOKED_TOKEN });
  grants.client = await stub.addGrant({ ...dev, accessToken: CLIENT_TOKEN, clientId: "some_mcp_client" });
  grants.short = await stub.addGrant({ ...dev, accessToken: SHORT_TOKEN, clientId: "context_heartbeat", expiresAt: Date.now() + 10_000 });
  grants.unplugged = await stub.addGrant({ ...dev, accessToken: UNPLUGGED_TOKEN });
});
after(() => {
  restoreS3?.();
});

/** A fake clock, moved by hand. */
function clock(start = Date.now()) {
  let at = start;
  return { now: () => at, move: (ms) => (at += ms) };
}

/** One `fetch` of the secret note through the door, with `sessions` as the door's kept sessions. */
async function door(token, sessions) {
  const { ctx, settle } = createWorkerCtx();
  const response = await serveTexMcp(
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/secret.md" } } }),
    }),
    env,
    ctx,
    ...(sessions ? [{ sessions }] : []),
  );
  const text = await response.text();
  await settle();
  return { status: response.status, text };
}

/** How many times the control plane was asked for `path` while `run` ran. */
async function asked(path, run) {
  const from = stub.calls.length;
  await run();
  return stub.calls.slice(from).filter((call) => call.path === path).length;
}

test("the door answers a Tex token's second call from its kept session, and opens its binding again", async () => {
  const sessions = createDoorSessions();
  assert.equal(await asked("/gateway/session", () => door(DEV_TOKEN, sessions)), 1);
  for (let i = 0; i < 2; i += 1) {
    const from = stub.calls.length;
    assert.ok((await door(DEV_TOKEN, sessions)).text.includes(DEV_SECRET));
    const paths = stub.calls.slice(from).map((call) => call.path);
    assert.equal(paths.filter((path) => path === "/gateway/session").length, 0, paths.join(", "));
    // A binding is a decrypted credential: opened per request, never kept (non-negotiable 1).
    assert.equal(paths.filter((path) => path === "/gateway/binding").length, 1, paths.join(", "));
  }
  // What the door kept for Dev is no credential: not the token, not the bucket's key.
  const kept = JSON.stringify(sessions.keptFor(await sha256Hex(DEV_TOKEN)));
  assert.ok(!kept.includes(DEV_TOKEN) && !kept.includes("wJalrXUtnFEMI") && !kept.includes("AKIAEXAMPLE"), kept);
});

test("a revoked grant is refused once the minute is up, and reads nothing", async () => {
  const time = clock();
  const sessions = createDoorSessions({ now: time.now });
  assert.equal((await door(REVOKED_TOKEN, sessions)).status, 200);
  stub.revoke(grants.revoked);
  // Within the minute the kept session still answers, but the binding is opened per request, and the control plane
  // refuses it for a revoked grant: nothing is read. (Where the workspace's object answers the binding it checks the
  // member there, not this grant, so the kept session may answer the whole minute: the cost this decision names.)
  time.move(DOOR_SESSION_TTL_MS - 1);
  const within = await door(REVOKED_TOKEN, sessions);
  assert.equal(within.status, 503);
  assert.ok(!within.text.includes(DEV_SECRET));
  time.move(1);
  const refused = await door(REVOKED_TOKEN, sessions);
  assert.equal(refused.status, 401);
  assert.ok(!refused.text.includes(DEV_SECRET));
  // And stays refused: the refusal is not kept as an answer, and nothing old comes back.
  assert.equal((await door(REVOKED_TOKEN, sessions)).status, 401);
});

test("a refusal is never kept: a token refused, then granted, is answered on its next call", async () => {
  const sessions = createDoorSessions();
  assert.equal((await door(LATE_TOKEN, sessions)).status, 401);
  assert.equal(await asked("/gateway/session", async () => assert.equal((await door(LATE_TOKEN, sessions)).status, 401)), 1, "the second refusal asked again");
  assert.equal(sessions.size, 0);
  await stub.addGrant({ workspaceId: "ws_doorsess_dev", role: "owner", userId: "user_doorsess_dev", accessToken: LATE_TOKEN, scopes: ["context:read", "context:private"], clientId: "context_texts" });
  assert.ok((await door(LATE_TOKEN, sessions)).text.includes(DEV_SECRET));
});

test("two tokens never share a session or a binding", async () => {
  const sessions = createDoorSessions();
  for (let round = 0; round < 3; round += 1) {
    const dev = await door(DEV_TOKEN, sessions);
    const eve = await door(EVE_TOKEN, sessions);
    assert.ok(dev.text.includes(DEV_SECRET) && !dev.text.includes(EVE_SECRET), dev.text);
    assert.ok(eve.text.includes(EVE_SECRET) && !eve.text.includes(DEV_SECRET), eve.text);
  }
  assert.equal(sessions.size, 2);
  // Asked directly: Eve's token resolves to Eve's grant, whatever Dev's token has kept.
  const plane = doorControlPlane(createControlPlane(env), env, sessions);
  const eve = await plane.resolveSession(EVE_TOKEN);
  assert.equal(eve.grantId, grants.eve);
  assert.ok(eve.workspaces.every((entry) => entry.workspaceId !== "ws_doorsess_dev"), JSON.stringify(eve.workspaces));
});

test("the key is the token's hash, never the token", async () => {
  const sessions = createDoorSessions();
  await door(DEV_TOKEN, sessions);
  assert.equal(sessions.holdsHash(await sha256Hex(DEV_TOKEN)), true);
  assert.equal(sessions.holdsHash(DEV_TOKEN), false);
});

test("a client that is not Tex is resolved on every door call", async () => {
  const sessions = createDoorSessions();
  const count = await asked("/gateway/session", async () => {
    await door(CLIENT_TOKEN, sessions);
    await door(CLIENT_TOKEN, sessions);
  });
  assert.equal(count, 2);
  assert.equal(sessions.size, 0);
});

test("/mcp never uses the door's kept sessions", async () => {
  // The door keeps Dev's Tex token in the env's own copy, as in production.
  await door(DEV_TOKEN);
  assert.equal(doorSessionsFor(env).holdsHash(await sha256Hex(DEV_TOKEN)), true);
  const count = await asked("/gateway/session", async () => {
    for (let i = 0; i < 2; i += 1) {
      const { ctx, settle } = createWorkerCtx();
      const response = await worker.fetch(
        new Request("https://mcp.context.test/mcp", {
          method: "POST",
          headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} }),
        }),
        env,
        ctx,
      );
      await response.text();
      await settle();
    }
  });
  // `/mcp` keeps sessions in a copy of its own for ten seconds (`mcpSessions.test.mjs`), so its first request asks even
  // though the door holds the token, and the door's copy is never what answers it.
  assert.equal(count, 1, "the first /mcp request resolved its token despite the door's kept session");
  assert.notEqual(mcpSessionsFor(env), doorSessionsFor(env));
});

test("a token's own expiry ends its entry sooner than the minute", async () => {
  // The fake clock starts ten seconds before the grant's own expiry, whatever the real clock says.
  const time = clock(stub.grants.get(grants.short).expiresAt - 10_000);
  const sessions = createDoorSessions({ now: time.now });
  await door(SHORT_TOKEN, sessions);
  time.move(5_000);
  assert.equal(await asked("/gateway/session", () => door(SHORT_TOKEN, sessions)), 0, "kept within the token's life");
  time.move(5_001);
  assert.equal(await asked("/gateway/session", () => door(SHORT_TOKEN, sessions)), 1, "asked again past the token's expiry");
});

test("a grant revoked through this gateway stops at the door at once", async () => {
  // The env's own copy, which the revoke paths forget from (`oauth/objectGrants.js`).
  assert.ok((await door(UNPLUGGED_TOKEN)).text.includes(DEV_SECRET));
  assert.equal(doorSessionsFor(env).holdsHash(await sha256Hex(UNPLUGGED_TOKEN)), true);
  assert.equal(await revokeAnywhere({ env, controlPlane: createControlPlane(env), token: UNPLUGGED_TOKEN, hint: "access", clientId: "context_texts" }), true);
  assert.equal(doorSessionsFor(env).holdsHash(await sha256Hex(UNPLUGGED_TOKEN)), false);
  const refused = await door(UNPLUGGED_TOKEN);
  assert.equal(refused.status, 401);
  assert.ok(!refused.text.includes(DEV_SECRET));
});

/* ------------------------------ the cache alone ------------------------------ */

const payload = (clientId, grantId, extra = {}) => ({ grantId, clientId, actorUserId: "u", scopes: ["context:read"], workspaces: [], ...extra });
const token = (n) => `cat_doorsess_unit_${String(n).padStart(22, "0")}`;

test("the cache is bounded, least recently used first", async () => {
  const sessions = createDoorSessions({ max: 3 });
  for (const n of [1, 2, 3]) await sessions.session(token(n), async () => payload("context_texts", `g${n}`));
  // Token 1 used again: token 2 is now the oldest.
  await sessions.session(token(1), async () => assert.fail("token 1 is kept"));
  await sessions.session(token(4), async () => payload("context_texts", "g4"));
  assert.equal(sessions.size, 3);
  assert.equal(sessions.holdsHash(await sha256Hex(token(2))), false);
  for (const n of [1, 3, 4]) assert.equal(sessions.holdsHash(await sha256Hex(token(n))), true, `token ${n}`);
});

test("each request is handed its own copy, so one request's change never reaches the next", async () => {
  const sessions = createDoorSessions();
  const first = await sessions.session(token(9), async () => payload("context_texts", "g9"));
  first.scopes.push("context:private");
  const second = await sessions.session(token(9), async () => assert.fail("kept"));
  second.workspaces.push({ workspaceId: "ws_other" });
  const third = await sessions.session(token(9), async () => assert.fail("kept"));
  assert.deepEqual(third.scopes, ["context:read"]);
  assert.deepEqual(third.workspaces, []);
});

test("a binding is never kept: the control plane is asked for it on every call, with the session kept", async () => {
  let asks = 0;
  const inner = {
    resolveSession: async () => payload("context_texts", "g20"),
    getStorageBinding: async (_token, workspaceId) => {
      asks += 1;
      return { binding: { status: "active", workspaceId, bucket: "b", secretAccessKey: "EXAMPLE-NOT-A-SECRET" } };
    },
  };
  const sessions = createDoorSessions();
  const plane = doorControlPlane(inner, {}, sessions);
  const t = token(20);
  await plane.resolveSession(t);
  assert.equal(sessions.size, 1, "the session is kept");
  for (let i = 0; i < 3; i += 1) await plane.getStorageBinding(t, "ws_a");
  assert.equal(asks, 3);
  assert.equal(plane.getStorageBinding, inner.getStorageBinding, "the binding is the control plane's own method");
  // Switched off, nothing is kept.
  assert.equal(doorControlPlane(inner, { TEX_DOOR_SESSIONS: "off" }, createDoorSessions()), inner);
});

test("an answer with a field the door does not know is never kept, so no token, secret or key is, and nothing is trimmed", async () => {
  const row = { workspaceId: "ws_a", slug: "a", role: "owner", kind: "personal", grantedNames: [] };
  const known = { defaultWorkspaceId: "ws_a", workspaces: [row], texterIdentity: { name: "Dev" } };
  for (const [n, extra] of [
    [30, { accessToken: token(30) }],
    [31, { refreshToken: "EXAMPLE-REFRESH" }],
    [32, { encryptionKey: { key: "EXAMPLE-KEY" } }],
    [33, { aFieldAddedLater: true }],
    [34, { workspaces: [{ ...row, binding: { secretAccessKey: "EXAMPLE-BINDING-SECRET" } }] }],
  ]) {
    const sessions = createDoorSessions();
    const answer = payload("context_texts", `g${n}`, { ...known, ...extra });
    let asks = 0;
    for (let i = 0; i < 2; i += 1) assert.equal(await sessions.session(token(n), async () => ((asks += 1), answer)), answer, "each call gets the answer whole");
    assert.equal(asks, 2, `asked every time: ${Object.keys(extra)}`);
    assert.equal(sessions.size, 0, `kept nothing: ${Object.keys(extra)}`);
  }
  const sessions = createDoorSessions();
  await sessions.session(token(21), async () => payload("context_texts", "g21", known));
  assert.equal(sessions.size, 1, "the same answer without one is kept");
});

test("a kept session is the whole answer, for the door and for /mcp", async () => {
  const answer = seatPayload();
  for (const sessions of [createDoorSessions(), mcpSessionsFor({})]) {
    await sessions.session(SEAT_TOKEN, async () => answer);
    assert.deepEqual(await sessions.session(SEAT_TOKEN, async () => assert.fail("kept")), answer);
  }
});

test("a seat run's session reads the same on each door call", async () => {
  const seen = [];
  const answer = seatPayload();
  const plane = doorControlPlane({ resolveSession: async () => answer }, {}, createDoorSessions());
  for (let i = 0; i < 3; i += 1) {
    const session = await resolvePresentedSession(new Request("https://gateway/mcp", { method: "POST", headers: { Authorization: `Bearer ${SEAT_TOKEN}` } }), { pathToken: null, path: "/mcp", slug: null, controlPlane: plane, seatRun: true });
    seen.push(session.seatRun);
  }
  assert.ok(seen[0]);
  assert.deepEqual(seen, [seen[0], seen[0], seen[0]]);
});

test("/mcp refuses a token that belongs to another route each time", async () => {
  const plane = mcpControlPlane({ resolveSession: async () => seatPayload() }, {});
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(resolvePresentedSession(new Request("https://gateway/mcp", { method: "POST", headers: { Authorization: `Bearer ${SEAT_TOKEN}` } }), { pathToken: null, path: "/mcp", slug: null, controlPlane: plane }), SessionRefusal);
  }
});

test("a kept session keeps the control plane's staging test account word, so a cached call is not refused on staging", async () => {
  const sessions = createDoorSessions();
  const t = token(22);
  await sessions.session(t, async () => payload("context_texts", "g22", { texLivePersona: true }));
  assert.equal(sessions.keptFor(await sha256Hex(t)).texLivePersona, true);
});
