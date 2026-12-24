// Mail rows in the real workspace object (`src/workspaceStore.js`, SUPA-292): its save, its delete, its tree and its
// alarm all reach the writer (`mailRows/writer.js`), an owner may ask how it went, and nobody else may. Made-up mail only.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { archiveRootFor } from "../src/mail/archive.js";
import { toolMailArchive } from "../src/tools/mailArchive.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { at, line, note } from "./mailRowsFixture.mjs";

const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "inbox", visibility: "team" }], notes: [] };
const DIRECT = "inbox/mail/direct/pos-1--pos-3.md";
const idOf = (n) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const ASK = line(at(0, 1), "ada", "bo", "[topic: Budget] Can you check it?", { kind: "ask" });

function world(env = { CONTEXT_MAIL_ROWS: "on" }) {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-mail-rows" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil() {}, getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {},
  };
  const open = (settings) => {
    const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", ...settings });
    return { object, store: object.ready() };
  };
  let live = open(env);
  live.store.rows.pinWorkspace("ws_fake");
  live.store.rows.put(["inbox", "inbox/mail", "inbox/mail/direct"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  live.store.rows.putRules(RULES, "member");
  live.store.rows.setHome("object");
  live.store.rows.markBackfilled(1);
  const ask = async (op, fields) => {
    const request = new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_fake", ...fields }) });
    return await (await live.object.fetch(request)).json();
  };
  return {
    ask,
    get store() { return live.store; },
    reopen: (settings) => (live = open(settings)),
    all: (query, ...binds) => sql.exec(query, ...binds).toArray(),
    create: (n, path, text) => ask("ws.create", { path, noteId: idOf(n), key: `notes/${idOf(n)}.md`, text, tier: "team", at: 5 }),
    text: (n) => new TextDecoder().decode(live.store.objects.get(`notes/${idOf(n)}.md`, {}).body),
    async check() {
      const answer = await ask("ws.mailrows.check", { scope: "private" });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer;
    },
  };
}

const send = (text, entry) => mail.appendMail(text, entry).changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), text);

test("one check ask goes past the notes one share looks at, to the workspace's end", async () => {
  const w = world();
  for (let n = 0; n < 250; n += 1) await w.store.objects.put(`notes/a${String(n).padStart(3, "0")}.md`, "# Plain\n");
  await w.store.objects.put("notes/b.md", note([ASK]));
  const answer = await w.check();
  assert.deepEqual([answer.notes, answer.messages, answer.next], [1, 1, null]);
});

test("a new mail note, a reply and an erased note reach the rows through the object's own save and delete", async () => {
  const w = world();
  const heard = [];
  w.store.mailRows.changes.listen((change) => heard.push(change));
  const made = await w.create(1, DIRECT, note([ASK]));
  assert.equal(made.adopted, true, JSON.stringify(made));
  assert.equal(w.all("SELECT chat FROM ws_mail_threads")[0].chat, "pos-1--pos-3", "its row landed after its bytes");
  await w.store.objects.put(`notes/${idOf(1)}.md`, send(w.text(1), { at: at(5, 1), from: "bo", to: "ada", text: "Checked.", replyTo: at(0, 1) }));
  assert.equal(w.all("SELECT state FROM ws_mail_threads")[0].state, "answered");
  assert.deepEqual((await w.check()).differences, []);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(heard.at(-1).chat, "pos-1--pos-3");
  assert.equal(heard.at(-1).what, "message");
  w.store.objects.delete(`notes/${idOf(1)}.md`);
  assert.equal(w.all("SELECT * FROM ws_mail_messages").length, 0);
});

test("mail saved before the switch is filled by the object's alarm, and only an owner hears how far it is", async () => {
  const w = world({});
  await w.create(1, DIRECT, note([ASK]));
  assert.deepEqual(await w.ask("ws.mailrows.status", { scope: "private" }), { served: false });
  w.reopen({ CONTEXT_MAIL_ROWS: "on" });
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 5_000;
    assert.ok(w.store.mailRows.wake() !== null);
    await w.reopen({ CONTEXT_MAIL_ROWS: "on" }).object.alarm();
  } finally {
    Date.now = realNow;
  }
  const status = await w.ask("ws.mailrows.status", { scope: "private" });
  assert.deepEqual(status, { served: true, ok: true, filled: true, failed: 0, notes: 1, messages: 1, threads: 1 });
  assert.deepEqual((await w.check()).differences, []);
  for (const op of ["ws.mailrows.status", "ws.mailrows.check"]) assert.deepEqual(await w.ask(op, { scope: "team" }), { served: true, ok: false, reason: "owner" });
});

test("the tidy's own writes leave every thread's rows equal to the notes", async () => {
  const now = Date.parse(at(0, 20));
  const w = world();
  const lines = [ASK, line(at(5, 1), "bo", "ada", "Checked.", { re: at(0, 1) }), line(at(6, 19), "ada", "bo", "[topic: Launch] When?", { kind: "ask" })];
  await w.create(1, DIRECT, note(lines));
  const noteAt = (path) => w.store.rows.byPath(path);
  const deps = {
    now: () => now, clock: () => now,
    read: async (_store, _scope, _rules, _overrides, path) => {
      const row = noteAt(path);
      if (!row) return { missing: true };
      const found = w.store.objects.get(row.storageKey, {});
      return { text: new TextDecoder().decode(found.body), etag: found.etag, visibility: "team" };
    },
    write: async (_store, _scope, _rules, _overrides, { path, content }) => {
      const row = noteAt(path);
      if (row) await w.store.objects.put(row.storageKey, content);
      else {
        await w.store.objects.put(`notes/${idOf(2)}.md`, content);
        w.store.rows.put([{ id: "row-copy", noteId: idOf(2), path, kind: "file", storageKey: `notes/${idOf(2)}.md`, at: 9 }]);
        w.store.onTreeChange({ paths: [path] });
      }
      return { content: [{ type: "text", text: "written" }] };
    },
    record: async () => {},
  };
  const listed = { notes: [{ path: DIRECT, folder: "f", counts: { closed: 1, old: 1, open: 1, waiting: 1 }, bytes: 900 }], truncated: false };
  const answer = await toolMailArchive({ actor: { role: "owner" }, objectMail: { threads: async () => listed } }, "private", [], new Map(), { dry_run: false }, deps);
  assert.equal(answer.isError, undefined, answer.content[0].text);
  assert.ok(noteAt(`${archiveRootFor(now)}${DIRECT}`), answer.content[0].text);
  assert.doesNotMatch(w.text(1), /Checked/);
  const threads = w.all("SELECT note_id, chat, topic, state, archived FROM ws_mail_threads ORDER BY last_at");
  assert.deepEqual(threads.map((row) => [row.note_id, row.chat, row.topic, row.state, row.archived]), [
    [idOf(1), "pos-1--pos-3", "Budget", "closed", idOf(2)],
    [idOf(1), "pos-1--pos-3", "Launch", "waiting", null],
  ]);
  assert.deepEqual((await w.check()).differences, []);
});
