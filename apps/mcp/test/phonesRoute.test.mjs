/**
 * `POST /files/phones` (`src/live/phonesRoute.js`, SUPA-376): only the app, only for the person the token is; and a
 * tapped alert names a note only to somebody who may open it now, every refusal alike.
 *
 * Sabotage, each confirmed to fail here: dropping the console-client check ("only the app"), answering the path without
 * asking the workspace's object ("closed to them since"), the reader's names sent as a Set, `asPerson` left out.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PHONES_PATH, handlePhones } from "../src/live/phonesRoute.js";

let skip = false;
try {
  await import("node:sqlite");
} catch {
  skip = "node:sqlite is not in this Node";
}
const { DIRECT, NOW, iso, noteOf, phone, world } = skip ? {} : await import("./phoneAlertsWorld.mjs");
const { sha256Hex } = await import("../src/controlPlane/client.js");
const { sessionFromPayload } = await import("../src/session.js");
const { normalizeSession } = await import("../src/sessionPayload.js");
const { objectToken } = await import("../src/workspaceStore/access.js");
const PAIR = "inbox/mail/direct/pos-1--pos-2.md";

/** Somebody signed in through the app, their session as their own object answers it. */
async function signedIn(w, who, { clientId = "context_console" } = {}) {
  const token = objectToken("access", `ws_${who}`, who.repeat(43).slice(0, 43));
  const tokenHash = await sha256Hex(token);
  await w.client(`ws_${who}`).access.connections.put([{ grantId: `g_${who}`, clientId, workspaceId: `ws_${who}`, scopes: ["context:read", "context:private"], tokenHash, refreshHash: await sha256Hex(`r${who}`), expiresAt: NOW + 3_600_000, status: "active", signIn: `s_${who}`, signInEnds: NOW + 86_400_000, at: NOW }]);
  const session = async () => sessionFromPayload(normalizeSession(await w.client(`ws_${who}`).access.session(tokenHash)), null, token);
  return async (body) => {
    const response = await handlePhones(new Request(`https://gateway.example.test${PHONES_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), await session(), { env: w.env });
    return { status: response.status, body: await response.json() };
  };
}

test("turned on, asked about and turned off, by the person the token is", { skip }, async (t) => {
  const w = await world(t);
  const ada = await signedIn(w, "ada");
  assert.deepEqual(await ada({ state: phone("one") }), { status: 200, body: { saved: false } });
  assert.deepEqual(await ada({ save: phone("one"), platform: "ios" }), { status: 200, body: { saved: true } });
  assert.deepEqual(await ada({ state: phone("one") }), { status: 200, body: { saved: true } });
  const bo = await signedIn(w, "bo");
  assert.deepEqual(await bo({ state: phone("one") }), { status: 200, body: { saved: false } });
  assert.deepEqual(await ada({ remove: phone("one") }), { status: 200, body: { removed: true } });
  assert.deepEqual(await ada({ state: phone("one") }), { status: 200, body: { saved: false } });
});

test("only the app may, and a body that is not one of the four is refused", { skip }, async (t) => {
  const w = await world(t);
  const client = await signedIn(w, "ada", { clientId: "claude-ai" });
  assert.equal((await client({ save: phone("one"), platform: "ios" })).status, 403);
  const ada = await signedIn(w, "bo");
  for (const body of ["", "[]", "{}", { save: 1 }, { state: phone("one"), who: "u_ada" }, { save: "https://example.com", platform: "ios" }, { save: phone("one"), platform: "android" }, { open: "x".repeat(2000) }]) assert.equal((await ada(body)).status, 400, JSON.stringify(body));
  assert.equal(w.logs.join("\n").includes("PushToken"), false);
});

test("a tapped alert opens its note, and says the same nothing once it is closed to them, gone, or somebody else's", { skip }, async (t) => {
  const w = await world(t);
  const bo = await signedIn(w, "bo");
  await bo({ save: phone("bo"), platform: "ios" });
  await w.write(DIRECT, PAIR, noteOf([`- ${iso(NOW)} atlas to bo: hello`]));
  const [{ data }] = await w.later();
  const opened = await bo({ open: data.alert });
  assert.equal(opened.body.opens.path, PAIR);
  assert.equal(opened.body.opens.slug, "team");
  assert.match(opened.body.opens.thread, /:t_/);
  assert.equal("workspaceId" in opened.body.opens, false);
  const nothing = { status: 200, body: { opens: null } };
  const cy = await signedIn(w, "cy");
  assert.deepEqual(await cy({ open: data.alert }), nothing);
  w.rules([{ path: PAIR, visibility: "private" }]);
  assert.deepEqual(await bo({ open: data.alert }), nothing);
  w.rules();
  assert.equal((await bo({ open: data.alert })).body.opens.path, PAIR);
  w.leave("bo");
  assert.deepEqual(await bo({ open: data.alert }), nothing);
});

test("a tapped alert opens a private note shared with them, by their account or their name, and nobody else's", { skip }, async (t) => {
  const w = await world(t);
  const bo = await signedIn(w, "bo");
  const cy = await signedIn(w, "cy");
  await bo({ save: phone("bo"), platform: "ios" });
  await w.write(DIRECT, PAIR, noteOf([`- ${iso(NOW)} atlas to bo: hello`]));
  const [{ data }] = await w.later();
  const shared = (visibility, grantees) => {
    w.store.access.put({ version: 2, rows: [{ token: DIRECT, kind: "file", path: PAIR, base: "private", grantees }], pending: [], accounts: true, sealsChats: false, moving: 0 });
    w.store.access.recordParity({ version: 2, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
    w.rules([{ path: PAIR, visibility }]);
  };
  shared(`@#${DIRECT}`, [{ kind: "user", id: "u_bo", role: "view" }]);
  assert.equal((await bo({ open: data.alert })).body.opens?.path, PAIR);
  assert.equal((await cy({ open: data.alert })).body.opens, null);
  shared("@bo", []);
  assert.equal((await bo({ open: data.alert })).body.opens?.path, PAIR);
});

test("somebody who never turned alerts on frees the phone the last person left, whose own sign-out never reached us", { skip }, async (t) => {
  const w = await world(t);
  const bo = await signedIn(w, "bo");
  await bo({ save: phone("one"), platform: "ios" });
  const cy = await signedIn(w, "cy");
  assert.deepEqual(await cy({ remove: phone("one") }), { status: 200, body: { removed: true } });
  await w.write(DIRECT, PAIR, noteOf([`- ${iso(NOW)} atlas to bo: hello`]));
  assert.equal((await w.later()).length, 0);
  assert.deepEqual(w.personStore("bo").person.phones.addresses(), []);
});
