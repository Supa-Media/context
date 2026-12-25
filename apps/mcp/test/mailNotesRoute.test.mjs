// The Mail page's notes through the gateway's front door, from the workspace object (`live/mailNotesRoute.js`,
// `workspaceStore/mailIndex.js`).
//
// 2026-11-25 (owner, approving the boards): "a mail icon underneath the map that opens up in a full page view - and
// it can show special views for mail to bots, mail to areas, and other regular notes". These cases send the request
// the app sends and check the answer is every note with mail the reader may see, newest first, never naming a note
// the reader may not see, and that a note's change is read again.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `handleMailNotes` and `sees` from the index → "a member is never told of a private note's
//     mail" fails.
//  2. The etag check dropped from the index (a summary kept forever) → "a new message is read again" fails.
import mail from "../../../packages/shared/src/mail.cjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken, ROW_KEYS } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { MAIL_NOTES_PATH, handleMailNotes, surfaceOf } from "../src/live/mailNotesRoute.js";
import { SURFACES } from "../../../scripts/mail-read-timings.mjs";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { mailSummaryOf, LAST_TEXT } from "../src/workspaceStore/mailIndex.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import { MAX_ATTEMPTS } from "../src/workspaceStore/restartRetry.js";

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

/** Workspace objects by name, each answering as the real object's `serveWorkspaceStore` does, writes included. */
function namespace() {
  const objects = new Map();
  const ops = [];
  return {
    ops,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const bodies = texObjects(sql);
        const store = {
          sql,
          objects: bodies,
          facts: workspaceFacts(sql, bodies),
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
        objects.set(id.name, {
          store,
          fetch: (request) => {
            ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op);
            return serveWorkspaceStore(store, request);
          },
        });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "products", visibility: "team" }],
  notes: [{ path: "areas/secret.md", visibility: "private" }],
};

function answerFor(workspaceId, notesHome) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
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

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** One person's own workspace on its object: their session, access, sealed binding and notes, all there. */
async function workspace(ns, env, { pwid, user, slug, notes, notesHome = "object" }) {
  const token = objectToken("access", pwid, "a".repeat(43));
  const access = workspaceClient(env, pwid).access;
  await access.pin(user);
  await access.reach.put([{ workspaceId: pwid, slug, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: `g-${pwid}`, clientId: "context-console", clientName: "Context", workspaceId: pwid, scopes: ["context:read", "context:write", "context:private"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, pwid);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${pwid}`));
  object.store.rows.pinWorkspace(pwid);
  const rows = ["areas", "areas/finance", "areas/finance/mail", "bots", "bots/grok-bot", "bots/grok-bot/mail", "products"].map((path) => ({ id: `d-${path}-${pwid}`, path, kind: "folder", at: 1 }));
  let n = 0;
  for (const [path, text] of Object.entries(notes)) {
    n += 1;
    const noteId = id(n + (slug === "alice" ? 0 : 100));
    rows.push({ id: `f-${pwid}-${n}`, path, kind: "file", at: n + 1, storageKey: `notes/${noteId}.md`, noteId, etag: `e-${pwid}-${n}` });
    await object.store.objects.put(`notes/${noteId}.md`, text);
  }
  object.store.rows.put(rows);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: user, personalWorkspaceId: pwid, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(pwid, notesHome), { secret: SECRET, workspaceId: pwid }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { token, object, pwid, user, slug };
}

const mailBlock = (...lines) => `\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;
const ALICE_NOTES = {
  "areas/finance/about.md": "---\nowner: Finance\n---\n# Finance\n",
  "areas/finance/mail/nora.md": `# Mail with Finance${mailBlock("- 2026-11-25T20:00:00.000Z @nora to everyone: How much this month?", "- 2026-11-25T20:01:00.000Z finance (Grok) to everyone [used 2%]: $512 so far.")}`,
  "bots/grok-bot/mail/nora.md": `# Mail with Grok Bot${mailBlock("- 2026-11-25T19:10:00.000Z @nora to everyone: Please check your card.")}`,
  "products/plan.md": `# Plan\n\nThe plan.${mailBlock("- 2026-11-25T18:00:00.000Z builder (Claude) joined", "- 2026-11-25T18:02:00.000Z builder (Claude) to reviewer [ask]: Can you check the cold path?")}`,
  "areas/secret.md": `# Secret${mailBlock("- 2026-11-25T21:00:00.000Z @nora to everyone: Only owners.")}`,
  "todo.md": "# Todo\n\nNo mail here, though it says ```mail once in passing.\n",
};

async function world() {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes: ALICE_NOTES });
  return { ns, env, alice };
}

const ask = async (w, who, body, prefix = `/@${who.slug}`) => {
  const response = await worker.fetch(
    new Request(`https://gateway.test${prefix}${MAIL_NOTES_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${who.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    createWorkerCtx(),
  );
  return { status: response.status, body: await response.json() };
};

const paths = (answer) => answer.notes.map((note) => note.path);

test("the route's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(MAIL_NOTES_PATH), { slug: null, path: MAIL_NOTES_PATH });
});

test("a note's mail is summed up: how many, who joined, and the newest, cut short", () => {
  assert.equal(mailSummaryOf("# Plain\n"), null);
  assert.equal(mailSummaryOf("Says ```mail but has no block.\n"), null);
  const summary = mailSummaryOf(ALICE_NOTES["products/plan.md"]);
  assert.deepEqual(summary, { count: 1, threads: 0, joined: ["builder"], apps: { builder: "Claude" }, last: { at: "2026-11-25T18:02:00.000Z", from: "builder", to: "reviewer", used: null, text: "Can you check the cold path?" }, waiting: { at: "2026-11-25T18:02:00.000Z", from: "builder", to: "reviewer" } });
  const long = mailSummaryOf(`# Long${mailBlock(`- 2026-11-25T18:02:00.000Z builder to everyone: ${"x".repeat(1000)}`)}`);
  assert.equal(long.last.text.length, LAST_TEXT);
});

test("every note with mail comes back, newest message first, from the object", { skip }, async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const { status, body } = await ask(w, w.alice, {});
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, "mailNotes");
  assert.equal(body.complete, true);
  assert.deepEqual(paths(body), ["areas/secret.md", "areas/finance/mail/nora.md", "bots/grok-bot/mail/nora.md", "products/plan.md"]);
  const finance = body.notes.find((note) => note.path === "areas/finance/mail/nora.md");
  assert.deepEqual(finance, { path: "areas/finance/mail/nora.md", count: 2, threads: 0, joined: ["@nora", "finance"], apps: { finance: "Grok" }, last: { at: "2026-11-25T20:01:00.000Z", from: "finance", to: "everyone", used: 2, text: "$512 so far." }, waiting: null });
  assert.ok(w.ns.ops.includes("ws.facts"), w.ns.ops.join(", "));
});

test("a summary kept before senders' apps were is read again, once", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice, {});
  const sql = w.alice.object.store.sql;
  const old = JSON.stringify({ count: 1, joined: ["builder"], last: null });
  sql.exec("UPDATE ws_mail_index SET summary = ? WHERE key = ?", old, `notes/${id(4)}.md`);
  const { body } = await ask(w, w.alice, {});
  assert.deepEqual(body.notes.find((note) => note.path === "products/plan.md").apps, { builder: "Claude" });
});

test("a new message is read again, and a note whose mail is gone drops out", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice, {});
  await w.alice.object.store.objects.put(`notes/${id(4)}.md`, `# Plan${mailBlock("- 2026-11-25T22:00:00.000Z reviewer to builder: Cold path ok.")}`);
  await w.alice.object.store.objects.put(`notes/${id(3)}.md`, "# Mail with Grok Bot\n");
  const { body } = await ask(w, w.alice, {});
  assert.deepEqual(paths(body), ["products/plan.md", "areas/secret.md", "areas/finance/mail/nora.md"]);
  assert.equal(body.notes[0].last.text, "Cold path ok.");
});

test("a member is never told of a private note's mail", { skip }, async () => {
  const w = await world();
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role: "member", groups: [], at: 1 }]);
  const { status, body } = await ask(w, w.alice, {});
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes("secret") && !JSON.stringify(body).includes("Only owners"), JSON.stringify(body));
  assert.ok(paths(body).includes("products/plan.md"));
});

test("one person's token never reads another person's mail", { skip }, async () => {
  const w = await world();
  const bob = await workspace(w.ns, w.env, { pwid: "pBob", user: "uBob", slug: "bob", notes: { "products/bobs.md": `# Bob${mailBlock("- 2026-11-25T18:00:00.000Z bob to everyone: hi")}` } });
  for (const prefix of ["/@alice", ""]) {
    const { status, body } = await ask(w, bob, {}, prefix);
    const text = JSON.stringify(body);
    for (const path of Object.keys(ALICE_NOTES)) assert.ok(!text.includes(path), `${prefix}: ${path} named to Bob: ${status} ${text}`);
  }
});

/** The handler alone, over a store whose object answers `mail` for the mail ask. */
function handlerStore(mail, { home = "object", rules = [{ prefix: "areas", vis: "team" }] } = {}) {
  const asked = [];
  const client = {
    facts: async (fields) => {
      asked.push(fields.ask);
      return { served: true, mail, complete: true, more: false };
    },
  };
  return {
    asked,
    store: {
      objectReading: { client, home, behind: false, scope: "team", names: [], workspaceId: "w1" },
      get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules, overrides: new PrivacyOverrides() } } : null),
    },
  };
}

const request = (body) => new Request(`https://gateway.test${MAIL_NOTES_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const TEAM = { scope: "team", scopes: ["context:read"], grantedGroups: new Set() };
const row = (path) => ({ path, count: 1, joined: ["a"], last: { at: "2026-11-25T18:00:00.000Z", from: "a", to: "everyone", used: null, text: "hi" } });

test("the gateway judges the reader itself: a note its rules hold back is never answered", async () => {
  const { store } = handlerStore([row("areas/a.md"), row("private/b.md")]);
  const response = await handleMailNotes(request({}), store, TEAM);
  assert.equal(response.status, 200);
  assert.deepEqual(paths(await response.json()), ["areas/a.md"]);
});

test("a workspace whose notes are not in its object yet is handed back, its object never asked", async () => {
  for (const home of ["bucket", "dual", null]) {
    const { store, asked } = handlerStore([row("areas/a.md")], { home });
    const response = await handleMailNotes(request({}), store, TEAM);
    assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }], String(home));
    assert.deepEqual(asked, [], String(home));
  }
});

test("a workspace behind on a change answers unavailable, so the app asks again in seconds, not minutes (Dev, 2026-12-13)", async () => {
  const binding = handlerStore([row("areas/a.md")]);
  binding.store.objectReading.behind = true;
  const response = await handleMailNotes(request({}), binding.store, TEAM);
  assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }]);
  assert.deepEqual(binding.asked, []);
  // The object's own word that a change is coming is the same: asked again soon.
  const object = handlerStore([]);
  object.store.objectReading.client.facts = async () => ({ served: true, mail: [], complete: true, behind: true });
  assert.equal((await handleMailNotes(request({}), object.store, TEAM)).status, 503);
});

test("a session without read access is refused before anything is asked", async () => {
  const { store, asked } = handlerStore([row("areas/a.md")]);
  const response = await handleMailNotes(request({}), store, { ...TEAM, scopes: [] });
  assert.equal(response.status, 403);
  assert.deepEqual(asked, []);
});

test("a request that is not one is refused", { skip }, async () => {
  const w = await world();
  const answer = await ask(w, w.alice, { folder: "areas" });
  assert.equal(answer.status, 400);
});

// Read receipts (Dev, 2026-11-26: "show read receipts whenever an agent reads a mail", "whenever a mail is read").
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  3. `canSee` dropped from `receipts` and `judge.sees` from `mailOps.js` `visibleNote` (both judge it, as for the
//     list) → "a member never learns who read a private note's mail" fails.
//  4. `hasMailBlock` check dropped from `ws.mail.read` → "a note without mail keeps no receipts" fails.
test("opening a conversation keeps the reader's read and answers who has read it", { skip }, async () => {
  const w = await world();
  const { status, body } = await ask(w, w.alice, { read: "bots/grok-bot/mail/nora.md" });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, "mailReads");
  assert.equal(body.path, "bots/grok-bot/mail/nora.md");
  assert.equal(body.reads.length, 1);
  assert.deepEqual({ ...body.reads[0], at: undefined }, { name: "@alice", by: "person", clientName: null, at: undefined });
  assert.ok(Number.isFinite(Date.parse(body.reads[0].at)));
  // A second open moves the same reader's read, never adds a reader.
  const again = await ask(w, w.alice, { read: "bots/grok-bot/mail/nora.md" });
  assert.equal(again.body.reads.length, 1);
});

test("a note without mail keeps no receipts", { skip }, async () => {
  const w = await world();
  const { status, body } = await ask(w, w.alice, { read: "todo.md" });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.reads, []);
});

test("a member never learns who read a private note's mail, nor leaves a read on it", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice, { read: "areas/secret.md" });
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role: "member", groups: [], at: 1 }]);
  const { status, body } = await ask(w, w.alice, { read: "areas/secret.md" });
  assert.equal(status, 404, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes("@alice"));
});

test("one person's token never reads another person's receipts", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice, { read: "products/plan.md" });
  const bob = await workspace(w.ns, w.env, { pwid: "pBob", user: "uBob", slug: "bob", notes: { "products/bobs.md": `# Bob${mailBlock("- 2026-11-25T18:00:00.000Z bob to everyone: hi")}` } });
  for (const prefix of ["/@alice", ""]) {
    const { body } = await ask(w, bob, { read: "products/plan.md" }, prefix);
    assert.ok(!JSON.stringify(body).includes("@alice"), `${prefix}: ${JSON.stringify(body)}`);
  }
});

test("a receipts ask that is not one is refused", { skip }, async () => {
  const w = await world();
  for (const body of [{ read: 3 }, { read: "a.md", more: 1 }, { read: "x".repeat(2000) }]) assert.equal((await ask(w, w.alice, body)).status, 400, JSON.stringify(body));
});

// Every production deploy restarts each workspace object, and a read caught mid-restart throws. Dev saw "Mail is taking
// longer than usual" at 11:31 PM ET on 2026-11-27, during a deploy, while every other load was served in under a second.
// Sabotage, confirmed: `onceMore` dropped from the list's facts ask → the first case answers 503.
function failingFacts(w, times) {
  const object = w.ns.get(w.ns.idFromName("workspace:pAlice"));
  const served = object.fetch;
  let left = times;
  const asked = { facts: 0 };
  object.fetch = (request) => {
    const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op;
    if (op === "ws.facts") asked.facts += 1;
    if (op === "ws.facts" && left > 0) {
      left -= 1;
      throw new Error("Durable Object reset because its code was updated.");
    }
    return served(request);
  };
  return asked;
}

test("the list is asked of the object once more when a restart drops the first ask", { skip }, async () => {
  const w = await world();
  failingFacts(w, 1);
  const { status, body } = await ask(w, w.alice, {});
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(paths(body), ["areas/secret.md", "areas/finance/mail/nora.md", "bots/grok-bot/mail/nora.md", "products/plan.md"]);
});

// The route's one more ask (`onceMore`) sits over the client's own bounded asks on a restart (`restartRetry.js`, SUPA-242):
// an object that keeps failing is still unavailable after a bounded number of asks, never a loop.
test("an object that keeps failing is unavailable: bounded asks, never a loop", { skip }, async () => {
  const w = await world();
  const asked = failingFacts(w, Infinity);
  const { status } = await ask(w, w.alice, {});
  assert.equal(status, 503);
  assert.ok(asked.facts >= 2 && asked.facts <= 2 * MAX_ATTEMPTS, String(asked.facts));
});

// Agent Mail's Waiting state (`mail.cjs` `openAsk`, Dev, 2026-11-28): an ask waits until the one it went to answers.
test("an ask waits until the one it went to answers, and an ask to everyone until anybody else does", () => {
  const events = (...lines) => mail.parseMail(`# M${mailBlock(...lines)}`).events;
  const ask = "- 2026-11-28T05:04:00.000Z muse to grok-bot [ask]: Take these four to Nora?";
  assert.deepEqual(mail.openAsk(events(ask)), { at: "2026-11-28T05:04:00.000Z", from: "muse", to: "grok-bot" });
  assert.notEqual(mail.openAsk(events(ask, "- 2026-11-28T05:05:00.000Z finance to everyone: unrelated")), null, "someone else's line answers nothing");
  assert.equal(mail.openAsk(events(ask, "- 2026-11-28T05:06:00.000Z grok-bot to muse: Done, Nora said yes.")), null);
  assert.equal(mail.openAsk(events(ask, "- 2026-11-28T05:06:00.000Z grok-bot to everyone: Nora said yes.")), null);
  const all = "- 2026-11-28T05:04:00.000Z muse to everyone [ask]: Who has the invoice?";
  assert.notEqual(mail.openAsk(events(all, "- 2026-11-28T05:05:00.000Z muse to everyone: Anyone?")), null, "the asker's own line answers nothing");
  assert.equal(mail.openAsk(events(all, "- 2026-11-28T05:06:00.000Z finance to everyone: I do.")), null);
  assert.equal(mail.openAsk(events("- 2026-11-28T05:04:00.000Z muse to grok-bot: FYI only.")), null, "a note is never waiting");
});

test("search finds the lines a word is in, replies' threads named, never in a note the reader may not see (Dev2, 2026-11-28)", { skip }, async () => {
  // Dev2, 2026-11-28: "agent mail needs its own search".
  const w = await world();
  await w.alice.object.store.objects.put(
    `notes/${id(2)}.md`,
    `# Mail with Finance${mailBlock("- 2026-11-25T20:00:00.000Z @nora to everyone: How much this month?", "- 2026-11-25T20:01:00.000Z finance (Grok) to everyone [used 2%] [re 2026-11-25T20:00:00.000Z]: $512 so far, Cloudflare included.")}`,
  );
  const { status, body } = await ask(w, w.alice, { q: "cloudflare" });
  assert.equal(status, 200, JSON.stringify(body));
  // The card counts the messages with replies.
  assert.equal(body.notes.find((note) => note.path === "areas/finance/mail/nora.md").threads, 1);
  assert.deepEqual(body.hits, [{ path: "areas/finance/mail/nora.md", at: "2026-11-25T20:01:00.000Z", from: "finance", to: "everyone", replyTo: "2026-11-25T20:00:00.000Z", text: "$512 so far, Cloudflare included." }]);
  // A sender's name finds their lines too.
  const byName = await ask(w, w.alice, { q: "builder" });
  assert.deepEqual(byName.body.hits.map((hit) => hit.path), ["products/plan.md"]);
  // `from:` keeps only what one mailbox sent, with or without words (Dev2, 2026-11-28: "see my poke bot and check which
  // mail its been sending out quickly"); `to:` what it was sent.
  const sent = await ask(w, w.alice, { q: "from:finance" });
  assert.deepEqual(sent.body.hits.map((hit) => `${hit.from}>${hit.to}`), ["finance>everyone"]);
  assert.deepEqual((await ask(w, w.alice, { q: "FROM:Finance cloudflare" })).body.hits.length, 1);
  assert.deepEqual((await ask(w, w.alice, { q: "from:finance invoice" })).body.hits, []);
  assert.deepEqual((await ask(w, w.alice, { q: "from:fin" })).body.hits, [], "a name is a whole name");
  assert.ok((await ask(w, w.alice, { q: "from:@nora" })).body.hits.every((hit) => hit.from === "@nora"));
  assert.deepEqual((await ask(w, w.alice, { q: "from:@nora month" })).body.hits.map((hit) => hit.text), ["How much this month?"]);
  assert.deepEqual((await ask(w, w.alice, { q: "to:reviewer" })).body.hits.map((hit) => hit.from), ["builder"]);
  // A member who may not see the owners' note never hears of a hit in it.
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role: "member", groups: [], at: 1 }]);
  const held = await ask(w, w.alice, { q: "only owners" });
  assert.equal(held.status, 200, JSON.stringify(held.body));
  assert.deepEqual(held.body.hits, []);
  // A search that is not one is refused.
  assert.equal((await ask(w, w.alice, { q: 5 })).status, 400);
  assert.equal((await ask(w, w.alice, { q: "x".repeat(201) })).status, 400);
});

// The app's reads are never answered from a session kept earlier: each asks the person's object. A sign-out revokes
// there (`apps/convex/functions/lib/accessHandOff/signedOut.ts`), so these are what it relies on.
test("attack: a token whose grant was revoked, or whose person was removed, reads no mail on the very next ask", { skip }, async () => {
  for (const end of [
    async (access) => await access.connections.revoke("g-pAlice", Date.now()),
    async (access) => await access.reach.remove([ROW_KEYS.reach({ workspaceId: "pAlice" })], Date.now()),
  ]) {
    const w = await world();
    for (let read = 0; read < 3; read += 1) assert.equal((await ask(w, w.alice, {})).status, 200);
    await end(workspaceClient(w.env, "pAlice").access);
    const after = await ask(w, w.alice, {});
    assert.equal(after.status, 401, JSON.stringify(after.body));
    assert.ok(!JSON.stringify(after.body).includes("mail/"), JSON.stringify(after.body));
  }
});

test("each read is logged under one fixed word for the part of the page it is for, and never a word it was sent", { skip }, async () => {
  const words = [[{ ask: "chats", view: "inbox" }, "inbox"], [{ ask: "chats", view: "team" }, "team"], [{ ask: "threads", chat: "a--b" }, "chat"], [{ ask: "threads", chats: ["a--b"] }, "ahead"], [{ ask: "threads", chat: "a--b", closed: true, q: "secret" }, "search"], [{ ask: "thread", thread: "t" }, "thread"], [{ ask: "asks" }, "asks"], [{ ask: "closed" }, "closed"], [{ ask: "chat", at: "n.md" }, "page"], [{ ask: "search", q: "secret" }, "search"], [{ ask: "search", q: " " }, "names"]];
  for (const [body, word] of words) assert.equal(surfaceOf(body), word);
  // The timings script reads these words and no other.
  assert.deepEqual([...new Set(words.map(([, word]) => word)), "act"].sort(), [...SURFACES].sort());
  assert.equal(surfaceOf({ ask: "chats", view: "projects/secret.md" }), "inbox");

  const w = await world();
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(line);
  try {
    await ask(w, w.alice, { ask: "search", q: "secret" });
  } finally {
    console.log = log;
  }
  const line = lines.map((each) => String(each)).find((each) => each.includes('"mail_notes"'));
  assert.equal(JSON.parse(line).surface, "search");
  assert.ok(!line.includes("secret"));
});
