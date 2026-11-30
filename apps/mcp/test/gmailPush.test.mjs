// Gmail push: the receiver at POST /google/push/gmail, the mailbox object's pull rule, and the daily watch renewal.
// Every Google key and token here is made in the test with WebCrypto and served from a fake certs fetch; nothing
// touches the network. Addresses and ids are example.invalid and fake values.
//
// Sabotage: verifyPushToken accepting any alg -> the alg tests fail; a dropped `aud` check -> the wrong-aud test
// fails; landedOn ignoring REPEAT_WINDOW_MS -> the repeat tests fail; renewGmailWatches calling Convex when push is
// off -> the unconfigured test fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleGmailPush } from "../src/gmailPush/receive.js";
import { renewGmailWatches, RENEW_BEFORE_MS } from "../src/gmailPush/renew.js";
import { REPEAT_WINDOW_MS, landedOn, stateOf, watchedOn } from "../src/gmailPush/mailbox.js";
import { gmailPushConfig } from "../src/gmailPush/config.js";
import { resetGoogleCertCache, verifyPushToken, GOOGLE_CERTS_URL } from "../src/gmailPush/oidc.js";

const AUDIENCE = "https://mcp.example.invalid/google/push/gmail";
const SERVICE_ACCOUNT = "push-sa@example-project.iam.gserviceaccount.com";
const TOPIC = "projects/example-project/topics/gmail-push";
const ENV = { PUBLIC_ORIGIN: "https://mcp.example.invalid", GMAIL_PUSH_TOPIC: TOPIC, GMAIL_PUSH_SERVICE_ACCOUNT: SERVICE_ACCOUNT };
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const ADDRESS = "person@example.invalid";

const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const json64url = (value) => b64url(enc.encode(JSON.stringify(value)));

async function rsaPair() {
  return crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
}

const KEY = await rsaPair();
const OTHER_KEY = await rsaPair();
const KID = "test-kid";
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", KEY.publicKey)), kid: KID, alg: "RS256", use: "sig" };

/** A token signed with `key` (default: Google's test key), claims merged over a valid default. */
async function signed(claims = {}, { key = KEY.privateKey, header = { alg: "RS256", kid: KID, typ: "JWT" } } = {}) {
  const nowSec = Math.floor(NOW / 1000);
  const payload = { iss: "https://accounts.google.com", aud: AUDIENCE, email: SERVICE_ACCOUNT, email_verified: true, iat: nowSec, exp: nowSec + 3600, ...claims };
  const input = `${json64url(header)}.${json64url(payload)}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(input)));
  return `${input}.${b64url(signature)}`;
}

function certsFetch() {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ keys: [publicJwk] }), { headers: { "cache-control": "public, max-age=3600" } });
  };
  return { fetchImpl, calls };
}

function pushRequest(token, data = { emailAddress: ADDRESS, historyId: "424242" }) {
  const envelope = { message: { data: Buffer.from(JSON.stringify(data)).toString("base64"), messageId: "1" }, subscription: "projects/example-project/subscriptions/push" };
  return new Request("https://mcp.example.invalid/google/push/gmail", {
    method: "POST",
    headers: { authorization: token === null ? "" : `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });
}

/** A mailbox over an in-memory storage, with the same three calls the Durable Object gives. */
function memoryMailbox(map = new Map()) {
  const storage = { get: async (key) => map.get(key), put: async (key, value) => void map.set(key, value) };
  return {
    map,
    landed: (now) => landedOn(storage, now),
    watched: (watch) => watchedOn(storage, watch),
    state: () => stateOf(storage),
  };
}

function controlPlaneFake({ mailboxes = [], renew = async () => ({ ok: true, expiresAt: NOW + 30 * 86400000 }) } = {}) {
  const calls = { landed: [], renew: [], mailboxes: 0 };
  return {
    calls,
    gmailPushLanded: async (connectionId, address) => {
      calls.landed.push([connectionId, address]);
      return { status: "ok" };
    },
    gmailPushMailboxes: async () => {
      calls.mailboxes += 1;
      return mailboxes;
    },
    gmailPushRenew: async (connectionId, topic) => {
      calls.renew.push([connectionId, topic]);
      return renew(connectionId, topic);
    },
  };
}

/** Runs one push and collects what it logged and what it handed to waitUntil. */
async function push(token, { env = ENV, now = NOW, fetchImpl, mailboxes, controlPlane, data } = {}) {
  resetGoogleCertCache();
  const logged = [];
  const background = [];
  const original = console.log;
  console.log = (line) => logged.push(line);
  try {
    const response = await handleGmailPush(pushRequest(token, data), env, { waitUntil: (work) => background.push(work) }, {
      now,
      fetchImpl: fetchImpl ?? certsFetch().fetchImpl,
      mailbox: mailboxes ?? (() => memoryMailbox()),
      controlPlane: controlPlane ?? controlPlaneFake(),
    });
    await Promise.all(background);
    return { status: response.status, logged };
  } finally {
    console.log = original;
  }
}

test("a valid push is acknowledged with 204 and makes one landed call", async () => {
  const cp = controlPlaneFake();
  const box = memoryMailbox(new Map([["connectionId", "conn-1"]]));
  const answer = await push(await signed(), { controlPlane: cp, mailboxes: () => box });
  assert.equal(answer.status, 204);
  assert.deepEqual(cp.calls.landed, [["conn-1", ADDRESS]]);
  assert.match(answer.logged.join("\n"), /"outcome":"pulled"/);
});

test("the push log never names the address, the token or the history id", async () => {
  const token = await signed();
  const answer = await push(token, { controlPlane: controlPlaneFake(), mailboxes: () => memoryMailbox(new Map([["connectionId", "conn-1"]])), data: { emailAddress: ADDRESS, historyId: "424242" } });
  const text = answer.logged.join("\n");
  assert.doesNotMatch(text, /person@|example\.invalid|424242|eyJ/);
});

for (const [name, claims] of [
  ["wrong audience", { aud: "https://elsewhere.example.invalid/google/push/gmail" }],
  ["wrong email", { email: "other@example-project.iam.gserviceaccount.com" }],
  ["email not verified", { email_verified: false }],
  ["expired", { exp: Math.floor(NOW / 1000) - 3600, iat: Math.floor(NOW / 1000) - 7200 }],
  ["wrong issuer", { iss: "https://evil.example.invalid" }],
  ["issued in the future", { iat: Math.floor(NOW / 1000) + 3600 }],
]) {
  test(`a push with a ${name} token is refused with 401 and no work`, async () => {
    const cp = controlPlaneFake();
    const { fetchImpl, calls } = certsFetch();
    const answer = await push(await signed(claims), { controlPlane: cp, fetchImpl });
    assert.equal(answer.status, 401);
    assert.deepEqual(cp.calls.landed, []);
    assert.equal(calls.length, 0, "a claims refusal fetches no keys");
  });
}

test("a token signed by another key is refused with 401", async () => {
  const cp = controlPlaneFake();
  const answer = await push(await signed({}, { key: OTHER_KEY.privateKey }), { controlPlane: cp });
  assert.equal(answer.status, 401);
  assert.deepEqual(cp.calls.landed, []);
});

test("a tampered payload is refused with 401", async () => {
  const token = await signed();
  const [header, , signature] = token.split(".");
  const forged = json64url({ iss: "https://accounts.google.com", aud: AUDIENCE, email: SERVICE_ACCOUNT, email_verified: true, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 3600, sub: "x" });
  const answer = await push(`${header}.${forged}.${signature}`);
  assert.equal(answer.status, 401);
});

test("unsigned and alg none tokens are refused with 401", async () => {
  const unsigned = `${json64url({ alg: "RS256", kid: KID })}.${json64url({ iss: "https://accounts.google.com", aud: AUDIENCE, email: SERVICE_ACCOUNT, email_verified: true, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 60 })}.`;
  const none = `${json64url({ alg: "none", kid: KID })}.${json64url({ iss: "https://accounts.google.com", aud: AUDIENCE, email: SERVICE_ACCOUNT, email_verified: true, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 60 })}.`;
  assert.equal((await push(unsigned)).status, 401);
  assert.equal((await push(none)).status, 401);
});

test("an HS256 token naming the key's kid is refused: the algorithm is never read from the token", async () => {
  const hmacKey = await crypto.subtle.importKey("raw", enc.encode("not-a-real-secret-value"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const header = json64url({ alg: "HS256", kid: KID });
  const payload = json64url({ iss: "https://accounts.google.com", aud: AUDIENCE, email: SERVICE_ACCOUNT, email_verified: true, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 3600 });
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, enc.encode(`${header}.${payload}`)));
  const token = `${header}.${payload}.${b64url(mac)}`;
  assert.equal(await verifyPushToken(token, { audience: AUDIENCE, serviceAccount: SERVICE_ACCOUNT, now: NOW, fetchImpl: certsFetch().fetchImpl }), false);
});

test("a push with no bearer token is refused with 401", async () => {
  assert.equal((await push(null)).status, 401);
});

test("while push is unconfigured, every push is refused with 401 and Google is not asked", async () => {
  const { fetchImpl, calls } = certsFetch();
  const cp = controlPlaneFake();
  for (const env of [{ ...ENV, GMAIL_PUSH_TOPIC: "" }, { ...ENV, GMAIL_PUSH_SERVICE_ACCOUNT: undefined }, { ...ENV, PUBLIC_ORIGIN: "" }, { ...ENV, GMAIL_PUSH_TOPIC: "projects/bad/topics/x" }]) {
    const answer = await push(await signed(), { env, fetchImpl, controlPlane: cp });
    assert.equal(answer.status, 401);
  }
  assert.equal(calls.length, 0, "no verify fetch while unconfigured");
  assert.deepEqual(cp.calls.landed, []);
});

test("a non-POST request is refused with 405", async () => {
  const response = await handleGmailPush(new Request("https://mcp.example.invalid/google/push/gmail", { method: "GET" }), ENV, undefined, {});
  assert.equal(response.status, 405);
});

test("a second push for the same mailbox within two minutes makes no second landed call", async () => {
  const cp = controlPlaneFake();
  const box = memoryMailbox(new Map([["connectionId", "conn-1"]]));
  const deps = { controlPlane: cp, mailboxes: () => box };
  assert.equal((await push(await signed(), deps)).status, 204);
  const second = await push(await signed({ iat: Math.floor((NOW + 60_000) / 1000) }), { ...deps, now: NOW + 60_000 });
  assert.equal(second.status, 204);
  assert.match(second.logged.join("\n"), /"outcome":"repeat"/);
  assert.equal(cp.calls.landed.length, 1);
});

test("a push after two minutes pulls again", async () => {
  const cp = controlPlaneFake();
  const box = memoryMailbox(new Map([["connectionId", "conn-1"]]));
  const deps = { controlPlane: cp, mailboxes: () => box };
  await push(await signed(), deps);
  const later = NOW + REPEAT_WINDOW_MS + 1000;
  const answer = await push(await signed({ iat: Math.floor(later / 1000) }), { ...deps, now: later });
  assert.equal(answer.status, 204);
  assert.equal(cp.calls.landed.length, 2);
});

test("a push for a mailbox with no connection is acknowledged and makes no call", async () => {
  const cp = controlPlaneFake();
  const answer = await push(await signed(), { controlPlane: cp, mailboxes: () => memoryMailbox() });
  assert.equal(answer.status, 204);
  assert.deepEqual(cp.calls.landed, []);
  assert.match(answer.logged.join("\n"), /"outcome":"unknown_mailbox"/);
});

for (const [name, data] of [
  ["not JSON", "not-json-at-all"],
  ["no emailAddress", { historyId: "1" }],
  ["an address with no @", { emailAddress: "nobody", historyId: "1" }],
]) {
  test(`a push whose data is malformed (${name}) is acknowledged with 204 and makes no call`, async () => {
    const cp = controlPlaneFake();
    const token = await signed();
    const request = new Request("https://mcp.example.invalid/google/push/gmail", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: { data: typeof data === "string" ? Buffer.from(data).toString("base64") : Buffer.from(JSON.stringify(data)).toString("base64") } }),
    });
    resetGoogleCertCache();
    const logged = [];
    const original = console.log;
    console.log = (line) => logged.push(line);
    try {
      const response = await handleGmailPush(request, ENV, undefined, { now: NOW, fetchImpl: certsFetch().fetchImpl, mailbox: () => memoryMailbox(), controlPlane: cp });
      assert.equal(response.status, 204);
    } finally {
      console.log = original;
    }
    assert.deepEqual(cp.calls.landed, []);
    assert.match(logged.join("\n"), /"outcome":"malformed"/);
  });
}

test("a body over 64 KB is refused with 413 once the token has checked out", async () => {
  const token = await signed();
  const request = new Request("https://mcp.example.invalid/google/push/gmail", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-length": String(70 * 1024) },
    body: "x".repeat(70 * 1024),
  });
  resetGoogleCertCache();
  const response = await handleGmailPush(request, ENV, undefined, { now: NOW, fetchImpl: certsFetch().fetchImpl, controlPlane: controlPlaneFake(), mailbox: () => memoryMailbox() });
  assert.equal(response.status, 413);
});

test("a failed landed call is answered 500 so Pub/Sub resends it", async () => {
  const token = await signed();
  const failing = { landed: async () => { throw new Error("object unreachable"); } };
  resetGoogleCertCache();
  const response = await handleGmailPush(pushRequest(token), ENV, undefined, { now: NOW, fetchImpl: certsFetch().fetchImpl, controlPlane: controlPlaneFake(), mailbox: () => failing });
  assert.equal(response.status, 500);
});

test("the Google keys are cached and an unknown kid is refetched at most once", async () => {
  resetGoogleCertCache();
  const { fetchImpl, calls } = certsFetch();
  const token = await signed();
  const opts = { audience: AUDIENCE, serviceAccount: SERVICE_ACCOUNT, now: NOW, fetchImpl };
  assert.equal(await verifyPushToken(token, opts), true);
  assert.equal(await verifyPushToken(token, opts), true);
  assert.equal(calls.length, 1, "a fresh cache answers without a second fetch");
  const unknown = await signed({}, { header: { alg: "RS256", kid: "rotated-away" } });
  assert.equal(await verifyPushToken(unknown, opts), false);
  assert.equal(calls.length, 2, "one refetch for the unknown kid, and no loop");
  assert.equal(calls.every((url) => url === GOOGLE_CERTS_URL), true);
});

test("gmailPushConfig is null unless both names are valid and PUBLIC_ORIGIN is set", () => {
  assert.deepEqual(gmailPushConfig(ENV), { topic: TOPIC, serviceAccount: SERVICE_ACCOUNT, audience: AUDIENCE });
  assert.deepEqual(gmailPushConfig({ ...ENV, PUBLIC_ORIGIN: "https://mcp.example.invalid/" }), { topic: TOPIC, serviceAccount: SERVICE_ACCOUNT, audience: AUDIENCE });
  assert.equal(gmailPushConfig({}), null);
  assert.equal(gmailPushConfig({ ...ENV, GMAIL_PUSH_SERVICE_ACCOUNT: "not-an-account" }), null);
  assert.equal(gmailPushConfig({ ...ENV, GMAIL_PUSH_TOPIC: "projects/example-project/subscriptions/x" }), null);
});

// ---- mailbox state rules ------------------------------------------------------------------------

test("landedOn pulls only when a connection is known and the last pull is two minutes old", async () => {
  const map = new Map();
  const storage = { get: async (k) => map.get(k), put: async (k, v) => void map.set(k, v) };
  assert.deepEqual(await landedOn(storage, NOW), { connectionId: null, pull: false });
  await watchedOn(storage, { connectionId: "conn-1", expiresAt: NOW + 1 });
  assert.deepEqual(await landedOn(storage, NOW), { connectionId: "conn-1", pull: true });
  assert.deepEqual(await landedOn(storage, NOW + REPEAT_WINDOW_MS - 1), { connectionId: "conn-1", pull: false });
  assert.deepEqual(await landedOn(storage, NOW + REPEAT_WINDOW_MS), { connectionId: "conn-1", pull: true });
});

test("watchedOn refuses an empty or non-finite watch and stores nothing", async () => {
  const box = memoryMailbox();
  assert.equal(await box.watched({ connectionId: "", expiresAt: NOW }), false);
  assert.equal(await box.watched({ connectionId: "conn-1", expiresAt: Number.NaN }), false);
  assert.deepEqual(await box.state(), { connectionId: null, watchExpiresAt: null });
});

// ---- the daily renewal ----------------------------------------------------------------------------

test("the renewal does nothing and asks Convex nothing while push is unconfigured", async () => {
  const cp = controlPlaneFake({ mailboxes: [{ connectionId: "conn-1", mailboxKey: ADDRESS }] });
  const logged = [];
  const original = console.log;
  console.log = (line) => logged.push(line);
  try {
    const result = await renewGmailWatches({ ...ENV, GMAIL_PUSH_TOPIC: undefined }, { now: NOW, controlPlane: cp, mailbox: () => memoryMailbox() });
    assert.deepEqual(result, { renewed: 0, skipped: 0 });
  } finally {
    console.log = original;
  }
  assert.equal(cp.calls.mailboxes, 0);
  assert.deepEqual(cp.calls.renew, []);
  assert.match(logged.join("\n"), /"outcome":"unconfigured"/);
});

test("the renewal renews only watches with no expiry, another connection, or one near its end, and stores each renewal", async () => {
  const boxes = new Map();
  const seed = (address, map) => boxes.set(address, memoryMailbox(map));
  seed("fresh@example.invalid", new Map([["connectionId", "conn-fresh"], ["watchExpiresAt", NOW + 10 * 86400000]]));
  seed("none@example.invalid", new Map([["connectionId", "conn-none"]]));
  seed("near@example.invalid", new Map([["connectionId", "conn-near"], ["watchExpiresAt", NOW + RENEW_BEFORE_MS - 1000]]));
  seed("moved@example.invalid", new Map([["connectionId", "conn-old"], ["watchExpiresAt", NOW + 10 * 86400000]]));
  const newExpiry = NOW + 7 * 86400000;
  const cp = controlPlaneFake({
    mailboxes: [
      { connectionId: "conn-fresh", mailboxKey: "fresh@example.invalid" },
      { connectionId: "conn-none", mailboxKey: "none@example.invalid" },
      { connectionId: "conn-near", mailboxKey: "near@example.invalid" },
      { connectionId: "conn-new", mailboxKey: "moved@example.invalid" },
    ],
    renew: async () => ({ ok: true, expiresAt: newExpiry }),
  });
  const result = await renewGmailWatches(ENV, { now: NOW, controlPlane: cp, mailbox: (key) => boxes.get(key) });
  assert.deepEqual(result, { renewed: 3, skipped: 1 });
  assert.deepEqual(cp.calls.renew, [["conn-none", TOPIC], ["conn-near", TOPIC], ["conn-new", TOPIC]]);
  assert.deepEqual(await boxes.get("none@example.invalid").state(), { connectionId: "conn-none", watchExpiresAt: newExpiry });
  assert.deepEqual(await boxes.get("near@example.invalid").state(), { connectionId: "conn-near", watchExpiresAt: newExpiry });
  assert.deepEqual(await boxes.get("fresh@example.invalid").state(), { connectionId: "conn-fresh", watchExpiresAt: NOW + 10 * 86400000 });
});

test("a refused renewal is logged and not stored, and the next mailbox still renews", async () => {
  const boxes = new Map([
    ["a@example.invalid", memoryMailbox(new Map([["connectionId", "conn-a"]]))],
    ["b@example.invalid", memoryMailbox(new Map([["connectionId", "conn-b"]]))],
  ]);
  const cp = controlPlaneFake({
    mailboxes: [{ connectionId: "conn-a", mailboxKey: "a@example.invalid" }, { connectionId: "conn-b", mailboxKey: "b@example.invalid" }],
    renew: async (connectionId) => (connectionId === "conn-a" ? { ok: false, why: "reconnect_required" } : { ok: true, expiresAt: NOW + 7 * 86400000 }),
  });
  const logged = [];
  const original = console.log;
  console.log = (line) => logged.push(line);
  let result;
  try {
    result = await renewGmailWatches(ENV, { now: NOW, controlPlane: cp, mailbox: (key) => boxes.get(key) });
  } finally {
    console.log = original;
  }
  assert.deepEqual(result, { renewed: 1, skipped: 0 });
  assert.deepEqual(await boxes.get("a@example.invalid").state(), { connectionId: "conn-a", watchExpiresAt: null });
  assert.match(logged.join("\n"), /"why":\{"reconnect_required":1\}/);
  assert.doesNotMatch(logged.join("\n"), /conn-a|conn-b|example\.invalid/);
});
