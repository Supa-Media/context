/**
 * The tickets the control plane signs for a workspace's objects (`src/texStore/signedTicket.js`): one it signed opens
 * that workspace and nothing else, with no question asked about it, and everything that is not one is refused.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createSign, generateKeyPairSync } from "node:crypto";

import { createControlPlane } from "../src/controlPlane.js";
import { forgetPublishedKeys, signTicket } from "../src/texStore/signedTicket.js";
import { handleSearchStoreWipe, handleTextsErase } from "../src/searchStoreDoor.js";
import { handleThreadsBackfill } from "../src/http/threadsBackfillDoor.js";
import { handleTexStoreDoor } from "../src/texStore/door.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";

const BASE = "https://control.test.invalid";
const SECRET = "s".repeat(40);
const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { jwk: { use: "sig", ...publicKey.export({ format: "jwk" }) }, pem: privateKey.export({ type: "pkcs8", format: "pem" }) };
};
const OURS = pair();
const THEIRS = pair();
const MINUTE = 60_000;

/**
 * A control plane publishing `keys()`, behind a data center that answers `near()` instead where the read may use its
 * copy. `asked` is every read: the address, and which of the two it went to.
 */
function world(keys = () => [OURS.jwk], near = keys) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    assert.equal(init.redirect, "manual", "the keys are never read from where this address sends on to");
    assert.ok(init.signal instanceof AbortSignal, "a read is given up");
    if (init.cf !== undefined) assert.deepEqual(init.cf, { cacheEverything: true, cacheTtlByStatus: { "200-299": 300, "300-599": -1 } });
    asked.push(`${url.replace(BASE, "")} ${init.cf === undefined ? "itself" : "near"}`);
    const published = (init.cf === undefined ? keys : near)();
    return published === null ? new Response("no", { status: 500 }) : Response.json({ keys: published });
  };
  const env = { CONTROL_PLANE_URL: BASE, GATEWAY_SECRET: SECRET };
  return { asked, env, controlPlane: createControlPlane(env, { fetchImpl }) };
}
const ticketFor = (over = {}) => signTicket({ privateKey: OURS.pem, workspaceId: "ws1", owners: ["person:ws1"], now: Date.now(), ttlMs: 5 * MINUTE, ...over });
/** A token of these claims, signed by hand: what `signTicket` would never write. */
function forged(claims, { header = { alg: "RS256" }, key = OURS.pem } = {}) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const said = `${part(header)}.${part(claims)}`;
  return `${said}.${createSign("RSA-SHA256").update(said).sign(key, "base64url")}`;
}
const seconds = () => Math.floor(Date.now() / 1000);
async function later(ms, run) {
  const realNow = Date.now;
  Date.now = () => realNow() + ms;
  try {
    return await run();
  } finally {
    Date.now = realNow;
  }
}
const good = () => ({ iss: "context-control-plane", aud: "context-workspace-objects", workspaceId: "ws1", owners: ["person:ws1"], iat: seconds(), exp: seconds() + 300 });

beforeEach(forgetPublishedKeys);

test("a signed ticket opens its workspace, and only the published keys are read, once", async () => {
  const { asked, controlPlane } = world();
  assert.deepEqual(await controlPlane.openTexStoreTicket(await ticketFor()), { workspaceId: "ws1", owners: ["person:ws1"] });
  assert.deepEqual(await controlPlane.openTexStoreTicket(await ticketFor({ workspaceId: "ws2", owners: ["person:ws2", "chat:c1"] })), { workspaceId: "ws2", owners: ["person:ws2", "chat:c1"] });
  assert.deepEqual(asked, ["/.well-known/jwks.json near"]);
});

test("a key with its line breaks turned into spaces signs the same", async () => {
  assert.notEqual(await world().controlPlane.openTexStoreTicket(await ticketFor({ privateKey: OURS.pem.trim().replace(/\n/g, " ") })), null);
});

test("the control case: a token of the right claims written by hand opens", async () => {
  assert.deepEqual(await world().controlPlane.openTexStoreTicket(forged(good())), { workspaceId: "ws1", owners: ["person:ws1"] });
});

for (const [what, ticket] of [
  ["signed by another key", () => forged(good(), { key: THEIRS.pem })],
  ["changed after it was signed", () => { const [head, , sign] = forged(good()).split("."); return `${head}.${Buffer.from(JSON.stringify({ ...good(), workspaceId: "ws9", owners: ["person:ws9"] })).toString("base64url")}.${sign}`; }],
  ["a person's session, signed by the same key", () => forged({ iss: BASE, aud: "convex", sub: "user|session", iat: seconds(), exp: seconds() + 300 })],
  ["a session that also names a workspace", () => forged({ ...good(), iss: BASE, aud: "convex" })],
  ["issued by somebody else", () => forged({ ...good(), iss: BASE })],
  ["meant for something else", () => forged({ ...good(), aud: "convex" })],
  ["over", () => forged({ ...good(), iat: seconds() - 400, exp: seconds() - 1 })],
  ["made to live eleven minutes", () => forged({ ...good(), exp: seconds() + 660 })],
  ["without a start, made to live a year", () => forged({ ...good(), iat: undefined, exp: seconds() + 31_536_000 })],
  ["from a minute and a half ahead", () => forged({ ...good(), iat: seconds() + 90, exp: seconds() + 300 })],
  ["of the older kind, a random word once kept as a row", () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")],
  ["with a part added", () => `${forged(good())}.x`],
  ["naming a workspace that is no id", () => forged({ ...good(), workspaceId: "ws/1", owners: ["person:ws/1"] })],
  ["naming a chat that is no id", () => forged({ ...good(), owners: ["person:ws1", "chat:../x"] })],
  ["made to live a day", () => forged({ ...good(), exp: seconds() + 86_400 })],
  ["from the future", () => forged({ ...good(), iat: seconds() + 300, exp: seconds() + 600 })],
  ["without an end", () => forged({ ...good(), exp: undefined })],
  ["naming another person's object", () => forged({ ...good(), owners: ["person:ws1", "person:ws2"] })],
  ["naming no owner", () => forged({ ...good(), owners: [] })],
  ["naming no workspace", () => forged({ ...good(), workspaceId: undefined, owners: ["person:undefined"] })],
  ["unsigned", () => { const [, claims] = forged(good()).split("."); return `${Buffer.from('{"alg":"none"}').toString("base64url")}.${claims}.`; }],
  ["said to be signed by a shared word", () => forged(good(), { header: { alg: "HS256" } })],
  ["not a token at all", () => "a.b.c"],
  ["in two parts", () => "a.b"],
]) {
  test(`a ticket ${what} opens nothing`, async () => {
    assert.equal(await world().controlPlane.openTexStoreTicket(ticket()), null);
  });
}

test("the signer refuses another person's object, or a workspace it would not read back", async () => {
  for (const over of [{ owners: ["person:ws2"] }, { owners: [] }, { workspaceId: "ws/1", owners: ["person:ws/1"] }]) await assert.rejects(ticketFor(over), /only this workspace's own/);
});

test("a new key is found past the data center's copy of the old one, by a new isolate and a warm one", async () => {
  const fresh = world(() => [OURS.jwk], () => [THEIRS.jwk]);
  assert.notEqual(await fresh.controlPlane.openTexStoreTicket(await ticketFor()), null);
  assert.deepEqual(fresh.asked.map((one) => one.split(" ")[1]), ["near", "itself"]);

  forgetPublishedKeys();
  let keys = [THEIRS.jwk];
  const warm = world(() => keys);
  assert.notEqual(await warm.controlPlane.openTexStoreTicket(forged(good(), { key: THEIRS.pem })), null);
  keys = [OURS.jwk];
  assert.notEqual(await warm.controlPlane.openTexStoreTicket(await ticketFor()), null);
});

test("tickets no key holds for ask the control plane itself once a minute, however many come", async () => {
  const { asked, controlPlane } = world();
  const wrong = forged(good(), { key: THEIRS.pem });
  for (let n = 0; n < 5; n += 1) assert.equal(await controlPlane.openTexStoreTicket(wrong), null);
  assert.equal(asked.length, 2);
  await later(61_000, () => controlPlane.openTexStoreTicket(forged(good(), { key: THEIRS.pem })));
  assert.equal(asked.length, 3);
});

test("a key no longer published is refused once the kept copy is old", async () => {
  let keys = [THEIRS.jwk];
  const { controlPlane } = world(() => keys);
  assert.notEqual(await controlPlane.openTexStoreTicket(forged(good(), { key: THEIRS.pem })), null);
  keys = [OURS.jwk];
  await later(301_000, async () => assert.equal(await controlPlane.openTexStoreTicket(forged(good(), { key: THEIRS.pem })), null));
});

test("a call is never left waiting on a read another call began, and each control plane has its own keys", async () => {
  const ticket = await ticketFor();
  let reads = 0;
  const env = { CONTROL_PLANE_URL: BASE, GATEWAY_SECRET: SECRET };
  // The first caller leaves, and its read never ends.
  const controlPlane = createControlPlane(env, { fetchImpl: () => ((reads += 1) === 1 ? new Promise(() => {}) : Promise.resolve(Response.json({ keys: [OURS.jwk] }))) });
  void controlPlane.openTexStoreTicket(ticket);
  assert.notEqual(await controlPlane.openTexStoreTicket(ticket), null);
  const other = createControlPlane({ CONTROL_PLANE_URL: "https://other.test.invalid", GATEWAY_SECRET: SECRET }, { fetchImpl: async () => Response.json({ keys: [THEIRS.jwk] }) });
  assert.equal(await other.openTexStoreTicket(ticket), null);
});

test("while a key is changing, a call looking at the old keys as another finds the new one still opens", async () => {
  const { controlPlane } = world(() => [OURS.jwk], () => [THEIRS.jwk]);
  const ticket = await ticketFor();
  const verify = crypto.subtle.verify.bind(crypto.subtle);
  let calls = 0;
  let other;
  // The first look at the old keys ends only once a second call has read the new ones.
  crypto.subtle.verify = async (...args) => {
    const first = (calls += 1) === 1;
    const held = await verify(...args);
    if (first) assert.notEqual(await (other = controlPlane.openTexStoreTicket(ticket)), null);
    return held;
  };
  try {
    assert.notEqual(await controlPlane.openTexStoreTicket(ticket), null);
  } finally {
    delete crypto.subtle.verify;
  }
  assert.ok(other);
});

test("a slow read of the data center's old copy never puts the old key back over the new one", async () => {
  const ticket = await ticketFor();
  const env = { CONTROL_PLANE_URL: BASE, GATEWAY_SECRET: SECRET };
  const waiting = [];
  const fetchImpl = async (url, init) => {
    if (init.cf === undefined) return Response.json({ keys: [OURS.jwk] });
    await new Promise((resolve) => waiting.push(resolve));
    return Response.json({ keys: [THEIRS.jwk] });
  };
  const controlPlane = createControlPlane(env, { fetchImpl });
  const quick = controlPlane.openTexStoreTicket(ticket);
  const slow = controlPlane.openTexStoreTicket(ticket);
  while (waiting.length < 2) await new Promise((resolve) => setImmediate(resolve));
  waiting[0]();
  assert.notEqual(await quick, null);
  waiting[1]();
  assert.notEqual(await slow, null);
  assert.notEqual(await controlPlane.openTexStoreTicket(ticket), null);
});

test("a key of another kind published beside ours is passed over", async () => {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  assert.notEqual(await world(() => [publicKey.export({ format: "jwk" }), OURS.jwk]).controlPlane.openTexStoreTicket(await ticketFor()), null);
});

for (const [what, answer] of [
  ["a failure", () => Response.json({ keys: [OURS.jwk] }, { status: 500 })],
  ["an address sent on to", () => new Response(null, { status: 302, headers: { location: "https://elsewhere.test.invalid" } })],
  ["no keys", () => Response.json({ keys: [] })],
  ["keys of another kind", () => Response.json({ keys: [{ kty: "EC" }] })],
  ["something else", () => new Response("<html>")],
]) {
  test(`keys answered with ${what} are not read, and the next call asks again`, async () => {
    let broken = true;
    const env = { CONTROL_PLANE_URL: BASE, GATEWAY_SECRET: SECRET };
    const controlPlane = createControlPlane(env, { fetchImpl: async () => (broken ? answer() : Response.json({ keys: [OURS.jwk] })) });
    await assert.rejects(controlPlane.openTexStoreTicket(await ticketFor()));
    broken = false;
    assert.notEqual(await controlPlane.openTexStoreTicket(await ticketFor()), null);
  });
}

/** Each door, and what it answers a call both proofs let through: no object is bound here, so that and nothing earlier. */
const DOORS = {
  workspace: [handleWorkspaceStoreDoor, { error: "workspace_store_unavailable" }],
  tex: [handleTexStoreDoor, { error: "tex_store_unavailable" }],
  "threads backfill": [handleThreadsBackfill, { error: "tex_store_unavailable" }],
  "search wipe": [handleSearchStoreWipe, { ok: false, empty: false }],
  "texts erase": [handleTextsErase, null],
};
for (const [name, [door, through]] of Object.entries(DOORS)) {
  test(`at the ${name} door: neither proof alone opens anything, and keys that cannot be read are a call to try again`, async () => {
    const ask = ({ secret = SECRET, given, owner = "person:ws1", controlPlane, env }) =>
      door(new Request("https://gateway.test/internal", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "x-workspace-ticket": given, "x-tex-ticket": given, "x-search-ticket": given, "x-tex-owner": owner, "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.state" })) },
        body: JSON.stringify({ owner }),
      }), env, { controlPlane });
    const given = await ticketFor();
    const open = { ...world(), given };
    const answer = await ask(open);
    assert.equal(answer.status, 503);
    if (through !== null) assert.deepEqual(await answer.json(), through);
    assert.notEqual((await (await ask(open)).json()).error, "control_plane_unavailable");
    assert.equal((await ask({ ...open, secret: "x".repeat(40) })).status, 401);
    assert.equal((await ask({ ...open, given: forged(good(), { key: THEIRS.pem }) })).status, 403);
    assert.equal((await ask({ ...open, given: `${"a".repeat(2_100)}.b.c` })).status, 400);
    if (name !== "workspace") assert.equal((await ask({ ...open, owner: "person:ws2", given: forged({ ...good(), owners: ["chat:c1"] }) })).status, 403);
    forgetPublishedKeys();
    const down = await ask({ ...world(() => null), given });
    assert.deepEqual([down.status, (await down.json()).error], [503, "control_plane_unavailable"]);
  });
}
