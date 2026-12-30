// A mail send's key, so a retry appends nothing (`tools/notes/mailSendKey.js`, `workspaceStore/mailSendKeys.js`;
// SUPA-177, signed off by Steve Jobs, 2026-12-08). A send can commit its line and lose its answer when the isolate is
// killed; its retry with the same key must answer as the first send did and leave the note as it is.
//
// Sabotage, confirmed (applied, run, named case failing, reverted; 2026-12-09):
//  1. The `priorSend` check dropped from `mail.js` → "a repeat with the same key appends nothing" fails (two lines).
//  2. The note's own line ignored for a pending key (`landed` forced false) → "a first send whose answer was lost is
//     found by its line" fails (the repeat appends).
//  3. The sender dropped from the key's lookup in `mailSendKeys.js` → "a key is the sender's own" fails.
//  4. The per-note cap's DELETE dropped → "a note keeps its newest 200 keys" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import mail from "../../../packages/shared/src/mail.cjs";
import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { KEEP_MS, KEEP_PER_NOTE, MAX_TIMES, mailSendKeys } from "../src/workspaceStore/mailSendKeys.js";
import { priorSend, sendKeyOf } from "../src/tools/notes/mailSendKey.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

/* -------------------------------------------------------------------------- */
/* The ledger                                                                 */
/* -------------------------------------------------------------------------- */

test("a kept send is found by its note, sender and key, pending until its answer is kept", { skip }, () => {
  const keys = mailSendKeys(durableSql());
  assert.equal(keys.get("r1", "workhorse", "call-1"), null);
  assert.equal(keys.put("r1", "workhorse", "call-1", { at: "2026-12-09T05:00:00.000Z" }), true);
  assert.deepEqual(keys.get("r1", "workhorse", "call-1"), { at: "2026-12-09T05:00:00.000Z", answer: null, times: ["2026-12-09T05:00:00.000Z"] });
  keys.put("r1", "workhorse", "call-1", { at: "2026-12-09T05:00:00.000Z", answer: "mail: sent to everyone" });
  assert.deepEqual(keys.get("r1", "workhorse", "call-1"), { at: "2026-12-09T05:00:00.000Z", answer: "mail: sent to everyone", times: ["2026-12-09T05:00:00.000Z"] });
});

test("two pending sends with one key keep both times, and a pending send never erases an answer", { skip }, () => {
  const keys = mailSendKeys(durableSql());
  const first = "2026-12-09T05:00:00.000Z";
  const second = "2026-12-09T05:00:01.000Z";
  assert.equal(keys.put("r1", "workhorse", "call-1", { at: first }), true);
  assert.equal(keys.put("r1", "workhorse", "call-1", { at: second }), true);
  const pending = keys.get("r1", "workhorse", "call-1");
  assert.equal(pending.answer, null);
  assert.deepEqual(pending.times, [first, second], "the second pending send adds its time instead of replacing the first's");
  keys.put("r1", "workhorse", "call-1", { at: first, answer: "sent" });
  keys.put("r1", "workhorse", "call-1", { at: second });
  const answered = keys.get("r1", "workhorse", "call-1");
  assert.equal(answered.answer, "sent", "a pending send from the other call leaves the kept answer");
  assert.equal(answered.at, first);
  assert.deepEqual(answered.times, [first, second]);
});

test("a key keeps its newest times", { skip }, () => {
  let clock = Date.parse("2026-12-09T05:00:00.000Z");
  const keys = mailSendKeys(durableSql(), { now: () => clock });
  const oldest = new Date(clock).toISOString();
  for (let index = 0; index <= MAX_TIMES; index += 1) {
    clock += 1;
    keys.put("r1", "workhorse", "call-1", { at: new Date(clock).toISOString() });
  }
  const kept = keys.get("r1", "workhorse", "call-1");
  assert.equal(kept.times.length, MAX_TIMES);
  assert.equal(kept.times.includes(oldest), false, "the oldest time went with the newest MAX_TIMES");
  assert.ok(kept.times.includes(new Date(clock).toISOString()));
});

test("a key is the sender's own, and the note's own", { skip }, () => {
  const keys = mailSendKeys(durableSql());
  keys.put("r1", "workhorse", "call-1", { at: "2026-12-09T05:00:00.000Z", answer: "sent" });
  assert.equal(keys.get("r1", "grok-bot", "call-1"), null, "another sender's key of the same words is not this one");
  assert.equal(keys.get("r2", "workhorse", "call-1"), null, "the same key on another note is another send");
});

test("a key is kept for a day", { skip }, () => {
  let clock = Date.parse("2026-12-09T05:00:00.000Z");
  const keys = mailSendKeys(durableSql(), { now: () => clock });
  keys.put("r1", "workhorse", "call-1", { at: "2026-12-09T05:00:00.000Z", answer: "sent" });
  clock += KEEP_MS - 1;
  assert.notEqual(keys.get("r1", "workhorse", "call-1"), null);
  clock += 2;
  assert.equal(keys.get("r1", "workhorse", "call-1"), null);
});

test("a note keeps its newest 200 keys", { skip }, () => {
  let clock = Date.parse("2026-12-09T05:00:00.000Z");
  const keys = mailSendKeys(durableSql(), { now: () => clock });
  for (let index = 0; index <= KEEP_PER_NOTE; index += 1) {
    clock += 1;
    keys.put("r1", "workhorse", `call-${index}`, { at: new Date(clock).toISOString(), answer: "sent" });
  }
  assert.equal(keys.get("r1", "workhorse", "call-0"), null, "the oldest went with the 201st");
  assert.notEqual(keys.get("r1", "workhorse", "call-1"), null);
  assert.notEqual(keys.get("r1", "workhorse", `call-${KEEP_PER_NOTE}`), null);
});

test("a malformed key or record is refused and never fails the send", { skip }, () => {
  const keys = mailSendKeys(durableSql());
  assert.equal(keys.put("r1", "workhorse", "has spaces", { at: "2026-12-09T05:00:00.000Z" }), false);
  assert.equal(keys.put("r1", "workhorse", "call-1", { at: "not a time" }), false);
  assert.equal(keys.get("r1", "workhorse", "x".repeat(201)), null);
  assert.deepEqual(sendKeyOf({ key: "toolu_01ABC" }, false), { key: "toolu_01ABC" });
  assert.deepEqual(sendKeyOf({}, false), { key: null });
  assert.match(sendKeyOf({ key: "a b" }, false).error, /^mail\.key is a key you pick once/);
  assert.match(sendKeyOf({ key: "k1" }, true).error, /drop it when joining/);
});

test("a pending key whose line never landed lets the send go", async () => {
  const pending = { objectMail: { key: async () => ({ sent: { at: "2026-12-09T05:00:00.000Z", answer: null } }) } };
  assert.deepEqual(await priorSend(pending, { path: "p.md", from: "workhorse", key: "k1", events: [] }), {});
  const landed = [{ kind: "mail", at: "2026-12-09T05:00:00.000Z", from: "workhorse" }];
  assert.match((await priorSend(pending, { path: "p.md", from: "workhorse", key: "k1", events: landed })).repeat, /already sent with key "k1".*answer was lost/);
  const other = [{ kind: "mail", at: "2026-12-09T05:00:00.000Z", from: "grok-bot" }];
  assert.deepEqual(await priorSend(pending, { path: "p.md", from: "workhorse", key: "k1", events: other }), {}, "another sender's line at that time is not this send's");
  assert.deepEqual(await priorSend({}, { path: "p.md", from: "workhorse", key: "k1", events: [] }), { unkept: true });
  assert.deepEqual(await priorSend({}, { path: "p.md", from: "workhorse", key: null, events: [] }), {});
});

test("a pending key is found by any of its times, not only the last one kept", async () => {
  const first = "2026-12-09T05:00:00.000Z";
  const second = "2026-12-09T05:00:01.000Z";
  const pending = { objectMail: { key: async () => ({ sent: { at: second, answer: null, times: [first, second] } }) } };
  const landed = [{ kind: "mail", at: first, from: "workhorse" }];
  const repeat = await priorSend(pending, { path: "p.md", from: "workhorse", key: "k1", events: landed });
  assert.match(repeat.repeat, /already sent with key "k1" at 2026-12-09T05:00:00\.000Z.*answer was lost/);
  assert.equal(repeat.at, first);
});

/* -------------------------------------------------------------------------- */
/* Through the front door, on a workspace whose notes live in its object      */
/* -------------------------------------------------------------------------- */

function namespace() {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = {
          sql,
          objects: texObjects(sql),
          rows: workspaceRows(sql),
          person: personRows(sql),
          members: workspaceMembers(sql),
          binding: bindingRows(sql),
          marks: workspaceMarks(sql),
          mirror: mirrorOutbox(sql),
          transact: (fn) => fn(),
          flushMirror: async () => ({ done: true }),
          mirrorSoon: async () => {},
        };
        objects.set(id.name, { store, fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const PWID = "pAlice";
const USER = "uAlice";
const SLUG = "alice";
const NOTE_ID = "0199a000-0000-7000-8000-0000000000c1";
const KEY = `notes/${NOTE_ID}.md`;
const PATH = "projects/plan.md";

function answerFor(workspaceId) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-sendkey.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", notesBackfilledAt: 1, status: "active" },
    searchIndex: null,
    meaningIndex: null,
    encryptionKey: null,
    rotation: null,
    noteCap: null,
    managedEncryption: null,
    privacy: RULES,
    idLayout: "keys",
    features: {},
    keyed: true,
  };
}

async function world() {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const aiToken = objectToken("access", PWID, "b".repeat(43));
  const access = workspaceClient(env, PWID).access;
  await access.pin(USER);
  await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: "gClaude", clientId: "claude", clientName: "Claude", workspaceId: PWID, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(aiToken), refreshHash: await sha256Hex(`${aiToken}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  await access.flags.put({ flags: [], at: 1 });
  const client = workspaceClient(env, PWID);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${PWID}`));
  object.store.rows.pinWorkspace(PWID);
  object.store.rows.put([
    { id: "d-projects", path: "projects", kind: "folder", at: 1 },
    { id: "f-plan", path: PATH, kind: "file", at: 2, storageKey: KEY, noteId: NOTE_ID, etag: "e-plan" },
  ]);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  await object.store.objects.put(KEY, "# Plan\n\nThe work.\n");
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(PWID), { secret: SECRET, workspaceId: PWID }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { env, aiToken, object };
}

/** The bucket the backup copies and activity lines are written behind to: kept in memory. */
function withBucket(run) {
  return async () => {
    const real = globalThis.fetch;
    const kept = new Map();
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (!url.hostname.endsWith("example-sendkey.test")) return await real(input, init);
      const key = url.pathname;
      if (request.method === "PUT") {
        kept.set(key, new Uint8Array(await request.arrayBuffer()));
        return new Response(null, { status: 200, headers: { etag: `"${kept.size}"` } });
      }
      if (request.method === "DELETE") {
        kept.delete(key);
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET" && url.searchParams.get("list-type") === "2") return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>", { status: 200 });
      if (!kept.has(key)) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      return new Response(request.method === "HEAD" ? null : kept.get(key), { status: 200, headers: { etag: `"${kept.size}"`, "content-length": String(kept.get(key).byteLength) } });
    };
    try {
      await run();
    } finally {
      globalThis.fetch = real;
    }
  };
}

async function rpc(w, name, args) {
  const response = await worker.fetch(
    new Request(`https://gateway.test/@${SLUG}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${w.aiToken}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    w.env,
    createWorkerCtx(),
  );
  const raw = await response.text();
  const result = JSON.parse(raw)?.result;
  return { text: result?.content?.[0]?.text ?? raw, isError: Boolean(result?.isError) };
}

async function lines(w) {
  const row = await w.object.store.objects.get(KEY);
  const text = typeof row.body === "string" ? row.body : new TextDecoder().decode(row.body);
  return mail.parseMail(text).events.filter((event) => event.kind === "mail");
}

test("a repeat with the same key appends nothing and answers as the first send did", { skip }, withBucket(async () => {
  const w = await world();
  const first = await rpc(w, "write_note", { path: PATH, mail: { text: "Pricing is done.", topic: "Pricing", key: "toolu_01first" } });
  assert.ok(!first.isError, first.text);
  assert.match(first.text, /mail: sent to everyone/);
  assert.equal((await lines(w)).length, 1);
  const again = await rpc(w, "write_note", { path: PATH, mail: { text: "Pricing is done.", topic: "Pricing", key: "toolu_01first" } });
  assert.ok(!again.isError, again.text);
  assert.match(again.text, /mail: sent to everyone/, "the first send's answer comes back");
  assert.match(again.text, /already sent with key "toolu_01first" at .*; this repeat appended nothing/);
  assert.equal((await lines(w)).length, 1, "the note holds one line");
}));

test("two sends with one key at once append one line", { skip }, withBucket(async () => {
  const w = await world();
  // Hold the first call's pending key write after it has read the note, let the second call finish, then release the
  // first: its write conflicts and re-reads, as SUPA-490's two simultaneous keyed sends did.
  const real = w.object.fetch;
  let release;
  const heldGate = new Promise((resolve) => { release = resolve; });
  let heldAt = null;
  w.object.fetch = async (request) => {
    if (heldAt === null) {
      let call = null;
      try { call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "null")); } catch {}
      let fields = null;
      if (call?.op === "ws.mail.key") {
        try { fields = await request.clone().json(); } catch {}
      }
      if (call?.op === "ws.mail.key" && fields?.at !== undefined && fields.answer === undefined) {
        heldAt = fields.at;
        await heldGate;
      }
    }
    return real(request);
  };
  const first = rpc(w, "write_note", { path: PATH, mail: { text: "Only once.", key: "k-race" } });
  while (heldAt === null) await new Promise((resolve) => setImmediate(resolve));
  // A later line time than the held call's, so the two pending times are distinct as they were 40 ms apart in production.
  while (Date.now() <= Date.parse(heldAt)) await new Promise((resolve) => setTimeout(resolve, 1));
  const second = await rpc(w, "write_note", { path: PATH, mail: { text: "Only once.", key: "k-race" } });
  assert.ok(!second.isError, second.text);
  assert.match(second.text, /mail: sent to everyone/);
  release();
  const again = await first;
  assert.ok(!again.isError, again.text);
  assert.match(again.text, /already sent with key "k-race" at .*; this repeat appended nothing/);
  assert.equal((await lines(w)).length, 1, "the note holds one line");
}));

test("a send with no key behaves as before: each call appends", { skip }, withBucket(async () => {
  const w = await world();
  for (const text of ["One.", "One."]) {
    const sent = await rpc(w, "write_note", { path: PATH, mail: { text } });
    assert.ok(!sent.isError, sent.text);
    assert.doesNotMatch(sent.text, /key/);
  }
  assert.equal((await lines(w)).length, 2);
}));

test("another key is another send", { skip }, withBucket(async () => {
  const w = await world();
  assert.ok(!(await rpc(w, "write_note", { path: PATH, mail: { text: "A.", key: "k-1" } })).isError);
  assert.ok(!(await rpc(w, "write_note", { path: PATH, mail: { text: "B.", key: "k-2" } })).isError);
  assert.equal((await lines(w)).length, 2);
}));

test("a first send whose answer was lost is found by its line, and its repeat appends nothing", { skip }, withBucket(async () => {
  const w = await world();
  const first = await rpc(w, "write_note", { path: PATH, mail: { text: "Deploy is green.", key: "k-lost" } });
  assert.ok(!first.isError, first.text);
  const [line] = await lines(w);
  // The isolate died after the note was saved and before the answer was kept: only the pending row remains.
  w.object.store.sql.exec("DELETE FROM ws_mail_send_keys WHERE note = 'f-plan' AND sender = ? AND key = 'k-lost'", line.from);
  w.object.store.sql.exec("DELETE FROM ws_mail_send_times WHERE note = 'f-plan' AND sender = ? AND key = 'k-lost'", line.from);
  const keys = mailSendKeys(w.object.store.sql);
  keys.put("f-plan", line.from, "k-lost", { at: line.at });
  const again = await rpc(w, "write_note", { path: PATH, mail: { text: "Deploy is green.", key: "k-lost" } });
  assert.ok(!again.isError, again.text);
  assert.match(again.text, /answer was lost, but its line is in the note/);
  assert.equal((await lines(w)).length, 1);
}));

test("a first send that never landed is sent by its repeat", { skip }, withBucket(async () => {
  const w = await world();
  // The first call kept its key pending and died before the note was saved.
  mailSendKeys(w.object.store.sql).put("f-plan", "agent", "k-died", { at: "2026-12-09T04:00:00.000Z" });
  const sent = await rpc(w, "write_note", { path: PATH, mail: { text: "Hello.", key: "k-died" } });
  assert.ok(!sent.isError, sent.text);
  assert.doesNotMatch(sent.text, /already sent/);
  assert.equal((await lines(w)).length, 1);
}));

test("a key that is not one is refused before anything is written", { skip }, withBucket(async () => {
  const w = await world();
  const sent = await rpc(w, "write_note", { path: PATH, mail: { text: "Hi.", key: "not a key!" } });
  assert.ok(sent.isError);
  assert.match(sent.text, /mail\.key is a key you pick once/);
  assert.equal((await lines(w)).length, 0);
}));

test("a bound, directed escalation survives the MCP door, and a keyed retry consumes no second wake", { skip }, withBucket(async () => {
  const w = await world();
  const client = workspaceClient(w.env, PWID);
  w.object.store.unifiedInbox = (bot) => bot === "builder";
  await client.mail.bind({ grantId: "gClaude", bot: "lead", name: "Lead" });
  await w.object.store.objects.put(KEY, "# Plan\n\n```mail\n- 2026-10-15T18:21:04.512Z builder (App) joined\n```\n");
  const args = { path: PATH, mail: { kind: "ask", to: "builder", text: "Please investigate.", topic: "Health", urgent: true, reason: "offline", key: "event1" } };
  const first = await rpc(w, "write_note", args);
  assert.ok(!first.isError, first.text);
  assert.doesNotMatch(first.text, /Urgent wake skipped/);
  const second = await rpc(w, "write_note", args);
  assert.match(second.text, /already sent/);
  const rows = w.object.store.sql.exec("SELECT sender, recipient, stamp FROM ws_mail_urgency").toArray();
  assert.deepEqual(rows.map(row => ({...row})), [{ sender: "lead", recipient: "builder", stamp: (await lines(w))[0].at }]);
  const invalid = await client.mail.urgent({ path: PATH, sender: "lead", grantId: "unbound", to: "builder", at: new Date().toISOString(), reason: "offline", scope: "team" });
  assert.equal(invalid.ok, false);
}));
