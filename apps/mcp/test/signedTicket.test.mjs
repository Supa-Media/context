/**
 * The tickets the control plane signs for a workspace's objects (`src/texStore/signedTicket.js`): one it signed opens
 * that workspace and nothing else, with no question asked about it, and everything that is not one is refused.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createSign, generateKeyPairSync } from "node:crypto";

import { createControlPlane } from "../src/controlPlane.js";
import { forgetPublishedKeys, signTicket } from "../src/texStore/signedTicket.js";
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

/** A control plane publishing `keys()`; `asked` is every address it was asked at. */
function world(keys = () => [OURS.jwk]) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(new URL(url).pathname);
    const published = keys();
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
const good = () => ({ iss: "context-control-plane", aud: "context-workspace-objects", workspaceId: "ws1", owners: ["person:ws1"], iat: seconds(), exp: seconds() + 300 });

beforeEach(forgetPublishedKeys);

test("a signed ticket opens its workspace, and only the published keys are read, once", async () => {
  const { asked, controlPlane } = world();
  assert.deepEqual(await controlPlane.openTexStoreTicket(await ticketFor()), { workspaceId: "ws1", owners: ["person:ws1"] });
  assert.deepEqual(await controlPlane.openTexStoreTicket(await ticketFor({ workspaceId: "ws2", owners: ["person:ws2", "chat:c1"] })), { workspaceId: "ws2", owners: ["person:ws2", "chat:c1"] });
  assert.deepEqual(asked, ["/.well-known/jwks.json"]);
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

test("a key changed since the last look is read again, and asking again is held to once a minute", async () => {
  let keys = [THEIRS.jwk];
  const { asked, controlPlane } = world(() => keys);
  assert.notEqual(await controlPlane.openTexStoreTicket(forged(good(), { key: THEIRS.pem })), null);
  keys = [OURS.jwk];
  assert.equal(await controlPlane.openTexStoreTicket(await ticketFor()), null, "inside the minute the kept keys stand");
  assert.equal(asked.length, 1);
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * MINUTE;
  try {
    assert.notEqual(await controlPlane.openTexStoreTicket(await ticketFor()), null);
    assert.equal(asked.length, 2);
  } finally {
    Date.now = realNow;
  }
});

test("at the doors: the ticket alone, or the secret alone, opens nothing, and keys that cannot be read are a call to try again", async () => {
  const ticket = await ticketFor();
  const call = encodeURIComponent(JSON.stringify({ op: "ws.state" }));
  const ask = (door, { secret = SECRET, given = ticket, owner = "person:ws1", controlPlane, env }) =>
    door(new Request("https://gateway.test/internal", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "x-workspace-ticket": given, "x-tex-ticket": given, "x-tex-owner": owner, "x-tex-call": call }, body: "{}" }), env, { controlPlane });
  for (const door of [handleWorkspaceStoreDoor, handleTexStoreDoor]) {
    const open = world();
    // No object is bound here, so a call both proofs let through is told that, and nothing earlier.
    assert.equal((await (await ask(door, open)).json()).error, door === handleTexStoreDoor ? "tex_store_unavailable" : "workspace_store_unavailable");
    assert.equal((await ask(door, { ...open, secret: "x".repeat(40) })).status, 401);
    assert.equal((await ask(door, { ...open, given: forged(good(), { key: THEIRS.pem }) })).status, 403);
    assert.equal((await ask(door, { ...open, given: `${"a".repeat(2_100)}.b.c` })).status, 400);
    forgetPublishedKeys();
    assert.equal((await ask(door, world(() => null))).status, 503);
    forgetPublishedKeys();
  }
  assert.equal((await ask(handleTexStoreDoor, { ...world(), owner: "person:ws2" })).status, 403);
});
