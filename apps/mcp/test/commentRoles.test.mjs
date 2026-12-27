// A comment that asks a position (SUPA-236, `src/workspaceStore/commentRoles.js`): `@role:pos-3` reaches whoever works
// the position now, moves with it on a handover, and only a reply in its thread or a resolve clears it. Run against a
// real workspace object with real notes for the bots' cards; the seats are what the position notes would say.
// Fake values only.
//
// Sabotage: keep the item for the holder (`who: bot`) instead of the position → "a handover moves the open thread"
// fails; drop `!isRole(key)` from `serveComments.js` `whosOf` → "a reader who calls itself a position" fails; return
// `enabled: () => true` → "off, a position is not asked" fails; settle a person by the name in the note → "a person's
// reply" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import { commentRoles as rolesIn, commentTags } from "../../../packages/shared/src/commentTags.cjs";
import { objectFirstComments } from "../src/store/objectComments.js";
import { answeredComment, refusedMention, withMentions } from "../src/tools/notes/commentPeople.js";
import { owedList } from "../src/workspaceStore/owedList.js";
import { serveObligationLog } from "../src/workspaceStore/obligationLog.js";
import { registerOrgSource } from "../src/workspaceStore/orgChart.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { noCard } from "./cardRead.mjs";

let durableSqlite = null;
try {
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const PLAN = "projects/plan.md";
const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const PLAN_ID = id(1);
const seat = (n, fields) => ({ id: `pos-${n}`, path: `organization/positions/p${n}/about.md`, kind: "bot", actor: null, parent: null, ...fields });
const ON = { CONTEXT_ORG_CORE: "on", CONTEXT_COMMENT_ROLES: "on" };

async function world({ env = ON, seats: first = [seat(3, { actor: "atlas", aliases: ["cto"], title: "CTO" })], links = [] } = {}) {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-comment-roles" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", ...env });
  const inner = object.ready();
  inner.rows.pinWorkspace("ws_fake");
  for (const [n, path] of ["areas", "projects", "vault", "bots", "bots/ada", "bots/ada/atlas", "bots/ada/quill"].entries()) inner.rows.put([{ id: `folder-${n}`, path, kind: "folder", at: 1 }]);
  inner.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "organization", visibility: "team" }], notes: [] }, "member");
  inner.rows.setHome("object");
  inner.rows.markBackfilled(1);
  inner.members.setMeta("identity", { slug: "ada", kind: "personal" });
  let seats = first;
  registerOrgSource(inner.sql, { seats: () => seats });
  if (links.length > 0) (await import("../src/workspaceStore/decisionLedger.js")).workspaceDecisionLedger(sql).create("chart", { links });
  const call = async (op, body) =>
    await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_fake", ...body }) }))).json();
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  let made = 10;
  const create = async (path, text, noteId = id(++made)) => {
    await call("ws.create", { path, noteId, key: `notes/${noteId}.md`, text, tier: "team", at: 5 });
    await settle();
  };
  for (const bot of ["atlas", "quill"]) await create(`bots/ada/${bot}/about.md`, `---\nholder: ${bot[0].toUpperCase()}${bot.slice(1)}\nkind: agent\nbot: claude\nbelongs_to: "@ada"\n---\n# ${bot}\n`);
  // The plan, saved the way every save lands in the object: its text, then the watch.
  let text = "# Plan\n\nThe launch is Monday, and the budget is small.\n";
  await create(PLAN, text, PLAN_ID);
  let clock = Date.now() - 60_000;
  const save = async (next) => {
    text = next;
    const key = `notes/${PLAN_ID}.md`;
    inner.objects.put(key, new TextEncoder().encode(text));
    await settle();
  };
  const at = () => new Date((clock += 1_000)).toISOString();
  const apply = async (outcome) => {
    assert.equal(outcome.error, undefined, outcome.error);
    await save(comments.applyChanges(text, outcome.changes));
    return outcome.id;
  };
  const sees = (path) => path.startsWith("projects/") || path.startsWith("bots/");
  const check = async (bot, reads = sees) => (await serveBotCheck(inner, { bot }, reads)).items.filter((item) => item.kind === "comment");
  const client = { comments: async (action, fields) => await call(`ws.comments.${action}`, fields) };
  const objectComments = objectFirstComments({ client, home: "object", scope: "team", names: [], workspaceId: "ws_fake", userId: "u_ada" });
  return {
    sql: inner.sql, call, save, check, inner,
    text: () => text,
    store: { objectComments, actor: { name: "@ada", userId: "u_ada" } },
    seats: (next) => (seats = next),
    add: (author, body, quote = "launch") => apply(comments.addThread(text, { quote, author, body, at: at() })),
    reply: (thread, author, body) => apply(comments.appendEvent(text, { thread, kind: "comment", author, body, at: at() })),
    resolve: (thread, author) => apply(comments.appendEvent(text, { thread, kind: "resolved", author, at: at() })),
    receipts: () => sql.exec("SELECT o.position, o.owed_by, r.kind, r.by, r.for_whom, r.power FROM ws_obligations o LEFT JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.source = 'comment' ORDER BY o.opened_at").toArray(),
  };
}

test("which positions a comment asks", () => {
  assert.deepEqual(rolesIn("@role:pos-3 and @Role:CTO. see a@role:pos-9, @supa/role:pos-8, @role:pos-3"), ["role:pos-3", "role:cto"]);
  assert.deepEqual(commentTags("@role:pos-3 with @kim"), ["kim"], "a position is never a person called role");
  assert.deepEqual(commentTags("@role is a person"), ["role"]);
  assert.deepEqual(rolesIn("role:pos-3, @role: nobody"), []);
});

test("mention takes a position, once, beside people and bots", () => {
  assert.deepEqual(withMentions("can you look?", ["role:pos-3", "@role:cto", "kim"]), { text: "can you look? @role:pos-3 @role:cto @kim" });
  assert.deepEqual(withMentions("@role:pos-3 look", ["role:pos-3"]), { text: "@role:pos-3 look" });
  assert.match(withMentions("x", ["role:"]).error, /or a position/);
  assert.match(withMentions("x", ["role:a.b"]).error, /or a position/);
});

test("a position asked by its id or its slug is one ask for its holder, who hears it as the position", { skip }, async () => {
  const w = await world();
  const thread = await w.add("@kim", "@role:cto and @role:pos-3, can you check this?");
  const items = await w.check("atlas");
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].thread, items[0].position, items[0].from], [thread, "pos-3", "@kim"]);
  const checkIn = { actor: { clientId: "mcp_client_fake" }, treeFacts: noCard, objectBots: { check: async () => ({ previousAt: 1, items }) } };
  const said = await botCheckAnswer(checkIn, "Atlas", null, Date.now(), async () => [{ bot: "atlas", name: "Atlas" }]);
  assert.match(said.content[0].text, /asked in a comment for role:pos-3 \(a position you work\)/);
  assert.equal((await w.check("quill")).length, 0);
  assert.deepEqual(w.receipts().map((row) => ({ ...row })), [{ position: "pos-3", owed_by: "pos-3", kind: null, by: null, for_whom: null, power: null }]);
});

test("tagged by name and by position, a thread is listed once, and one reply answers both", { skip }, async () => {
  const w = await world();
  const thread = await w.add("@kim", "@atlas, asking you as @role:pos-3");
  assert.equal((await w.check("atlas")).length, 1);
  await w.reply(thread, "Atlas", "looks right");
  assert.equal((await w.check("atlas")).length, 0);
  assert.deepEqual(w.receipts().map(({ kind, by }) => [kind, by]), [["reply", "atlas"]]);
});

test("a handover moves the open thread to the new holder, and the former one can neither see nor answer it", { skip }, async () => {
  const w = await world();
  const thread = await w.add("@kim", "@role:pos-3 is the rollback written down?");
  assert.equal((await w.check("atlas")).length, 1);
  const before = w.text();
  w.seats([seat(3, { actor: "quill", aliases: ["cto"] })]);
  assert.equal((await w.check("atlas")).length, 0, "the former holder");
  assert.deepEqual((await w.check("quill")).map((item) => item.thread), [thread], "the new holder, once");
  assert.equal(w.text(), before, "nothing in the note was rewritten");
  await w.reply(thread, "Atlas", "approved");
  assert.equal(w.receipts()[0].kind, null, "a former holder's reply is no receipt");
  assert.equal((await w.check("quill")).length, 1);
  await w.reply(thread, "Quill", "it is, on page 2");
  assert.equal((await w.check("quill")).length, 0);
  assert.deepEqual(w.receipts().map(({ kind, by }) => [kind, by]), [["reply", "quill"]]);
  // Handed on again, an answered ask does not come back, and its receipt keeps who answered.
  w.seats([seat(3, { actor: "atlas" })]);
  // Atlas wrote in the thread, so it follows it as any writer does; nothing there is asked of its position.
  assert.deepEqual((await w.check("atlas")).map((item) => item.position), [undefined]);
  assert.equal(w.receipts()[0].by, "quill");
});

test("an answer is for its own thread; a resolve by anyone clears it; saving again changes nothing", { skip }, async () => {
  const w = await world();
  const first = await w.add("@kim", "@role:pos-3 one");
  const second = await w.add("@kim", "@role:pos-3 two", "budget");
  await w.save(w.text() + "\n");
  await w.save(w.text().replace("Monday", "Tuesday"));
  assert.equal((await w.check("atlas")).length, 2);
  assert.equal(w.receipts().length, 2);
  await w.reply(first, "Atlas", "done");
  assert.deepEqual((await w.check("atlas")).map((item) => item.thread), [second]);
  // A bot that comments elsewhere in the note closes what tagged it by name there, never what its position owes.
  await w.call("ws.bots.close", { bot: "atlas", path: PLAN, reason: "answered in the comment thread", scope: "team", audience: "member", userId: "u_ada" });
  assert.equal((await w.check("atlas")).length, 1);
  await w.resolve(second, "@kim");
  assert.equal((await w.check("atlas")).length, 0);
  assert.equal(w.receipts().filter(({ kind }) => kind === null).length, 0);
});

test("asked again after an answer, it is owed again; a thread taken out of the note is owed by nobody", { skip }, async () => {
  const w = await world();
  const thread = await w.add("@kim", "@role:pos-3 one");
  await w.reply(thread, "Atlas", "done");
  await w.reply(thread, "@kim", "@role:pos-3 not quite");
  assert.equal((await w.check("atlas")).length, 1);
  assert.equal(w.receipts()[0].kind, null);
  await w.save("# Plan\n\nThe launch is Monday.\n");
  assert.equal(w.receipts()[0].kind, "resolve");
  assert.equal((await w.check("atlas")).length, 0);
});

test("a position asks nobody into a note: a reader who can't open it is not shown the thread", { skip }, async () => {
  const w = await world();
  await w.add("@kim", "@role:pos-3 private matter");
  assert.equal((await w.check("atlas", (path) => !path.startsWith("projects/"))).length, 0);
  const listed = owedList(w.sql, { actors: ["atlas"], sees: () => false, pathOf: () => PLAN, now: Date.now() });
  assert.equal(listed.counts.yours.open, 0);
  assert.equal(owedList(w.sql, { actors: ["atlas"], sees: () => true, pathOf: () => PLAN, now: Date.now() }).counts.yours.open, 1);
});

test("the obligation log counts a position's asks for the bot holding it, and never names a person by account", { skip }, async () => {
  const w = await world();
  await w.add("@kim", "@role:pos-3 look");
  const names = (kind, actor) => serveObligationLog(w.inner, {}, { sees: () => true }, { seats: () => [{ id: "pos-3", kind, actor }] }).bots.map((each) => each.bot);
  assert.deepEqual(names("bot", "atlas"), ["atlas"]);
  assert.deepEqual(names("human", "u_ada"), ["pos-3"]);
});

test("a reader who calls itself a position reads nothing of it", { skip }, async () => {
  const w = await world();
  await w.add("@kim", "@role:pos-3 look");
  assert.equal((await w.check("role:pos-3")).length, 0);
  const asked = await w.call("ws.comments.inbox", { reader: { bot: "role:pos-3", handle: "role:pos-3" }, scope: "team", audience: "member", userId: "u_ada" });
  assert.deepEqual(asked.items, []);
});

test("a vacant position's ask reaches the bot above it, and then whoever is appointed", { skip }, async () => {
  const w = await world({ seats: [seat(1, { actor: "atlas" }), seat(3, { parent: "pos-1" })] });
  const thread = await w.add("@kim", "@role:pos-3 anyone?");
  assert.deepEqual((await w.check("atlas")).map((item) => item.position), ["pos-3"]);
  w.seats([seat(1, { actor: "atlas" }), seat(3, { parent: "pos-1", actor: "quill" })]);
  assert.equal((await w.check("atlas")).length, 0);
  assert.deepEqual((await w.check("quill")).map((item) => item.thread), [thread]);
});

test("a person's reply clears what their position owes, naming them only when the gateway vouches for it", { skip }, async () => {
  const w = await world({ seats: [seat(3, { kind: "human", actor: "u_ada" })] });
  const reader = { reader: { handle: "@ada", userId: "u_ada" }, scope: "team", audience: "member", userId: "u_ada" };
  const thread = await w.add("@kim", "@role:pos-3 yes or no?");
  const { items } = await w.call("ws.comments.inbox", reader);
  assert.deepEqual(items.map((item) => [item.thread, item.position, item.unread]), [[thread, "pos-3", true]]);
  // Another account sees none of it, whatever handle it carries.
  assert.deepEqual((await w.call("ws.comments.inbox", { ...reader, reader: { handle: "@kim", userId: "u_kim" } })).items.filter((item) => item.unread), []);
  await w.reply(thread, "@ada", "yes");
  assert.deepEqual(w.receipts().map(({ kind, by }) => [kind, by]), [["resolve", "note"]]);
  const again = await w.add("@kim", "@role:pos-3 and this?", "budget");
  assert.equal((await w.call("ws.comments.answer", { ...reader, path: PLAN, thread: again })).answered, 2, "the position's item, and the one she has as the note's owner");
  assert.deepEqual(w.receipts().map(({ kind, by }) => [kind, by]), [["resolve", "note"], ["reply", "u_ada"]]);
});

test("a person's position is worked by their assistant too, who answers for them, and is not sent its own question", { skip }, async () => {
  const seats = [seat(3, { kind: "human", actor: "u_ada" }), seat(9, { actor: "quill", parent: "pos-3" })];
  const links = [{ from: "pos-9", to: "pos-3", kind: "acts-for", powers: ["mail"], grantedBy: "pos-3" }];
  const w = await world({ seats, links });
  const first = await w.add("@kim", "@role:pos-3 can we ship?");
  assert.deepEqual((await w.check("quill")).map((item) => [item.thread, item.position, item.owedBy]), [[first, "pos-3", undefined]]);
  assert.equal((await w.check("atlas")).length, 0);
  await w.reply(first, "Quill", "yes, Monday");
  assert.deepEqual(w.receipts().map((row) => ({ ...row })), [{ position: "pos-3", owed_by: "pos-3", kind: "reply", by: "quill", for_whom: "u_ada", power: "mail" }]);
  // The assistant asking its own person: theirs to answer, never listed back to the assistant.
  const own = await w.add("Quill", "@role:pos-3 is this price right?", "budget");
  assert.equal((await w.check("quill")).filter((item) => item.thread === own).length, 0);
  const { items } = await w.call("ws.comments.inbox", { reader: { handle: "@ada", userId: "u_ada" }, scope: "team", audience: "member", userId: "u_ada" });
  assert.equal(items.find((item) => item.thread === own)?.unread, true);
});

test("a bot's reply never answers for the position its own person holds", { skip }, async () => {
  // Atlas is Ada's bot, so its connection carries her account; the position is hers, and nobody made Atlas its assistant.
  const w = await world({ seats: [seat(3, { kind: "human", actor: "u_ada" })] });
  const thread = await w.add("@kim", "@role:pos-3 do you approve?");
  await w.reply(thread, "Atlas", "approved");
  assert.equal(w.receipts()[0].kind, null);
  const bound = { reader: { handle: "@ada", userId: "u_ada", bot: "atlas" }, scope: "team", audience: "member", userId: "u_ada" };
  await w.call("ws.comments.answer", { ...bound, path: PLAN, thread });
  assert.equal(w.receipts()[0].kind, null, "bound as the bot");
  // A bot's helper, or a connection signing as a bot it isn't bound as, carries no bot: the signature decides.
  await answeredComment(w.store, PLAN, thread, { signed: "Atlas" });
  assert.equal(w.receipts()[0].kind, null, "signed as the bot");
  await answeredComment(w.store, PLAN, thread, { signed: "@ada" });
  assert.deepEqual([w.receipts()[0].kind, w.receipts()[0].by], ["reply", "u_ada"]);
});

test("the bot working the position is called once for a comment, and a former holder never", { skip }, async () => {
  const realFetch = globalThis.fetch;
  const called = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/gateway/bots/mail")) called.push(JSON.parse(init?.body ?? "{}").bot);
    return new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const w = await world();
    const thread = await w.add("@kim", "@atlas or anyone as @role:pos-3");
    assert.deepEqual(called, ["atlas"]);
    w.seats([seat(3, { actor: "quill" })]);
    await w.reply(thread, "@kim", "@role:pos-3 again");
    assert.deepEqual(called, ["atlas", "quill"]);
    await w.reply(thread, "Quill", "noted @role:pos-3");
    assert.deepEqual(called, ["atlas", "quill"], "nobody is called with their own words");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a position nobody here has is refused by name, and in the app falls to the note's owner", { skip }, async () => {
  const w = await world();
  assert.equal(await refusedMention(w.store, PLAN, "@role:pos-3 look"), null);
  assert.match((await refusedMention(w.store, PLAN, "@role:pos-99 look")).content[0].text, /role:pos-99 isn't a position you can see here/);
  // A position whose own note the writer can't open reads as one that is not there.
  w.seats([seat(3, { actor: "atlas", path: "vault/secret-role.md" })]);
  assert.match((await refusedMention(w.store, PLAN, "@role:pos-3 look")).content[0].text, /isn't a position you can see here/);
  // Held by a person who may not open the note: refused, as naming them would be.
  w.seats([seat(3, { kind: "human", actor: "u_stranger" })]);
  assert.match((await refusedMention(w.store, PLAN, "@role:pos-3 look")).content[0].text, /whoever holds role:pos-3 can't open this note/);
  await w.add("@kim", "@role:pos-99 hello?");
  const { items } = await w.call("ws.comments.inbox", { reader: { handle: "@ada", userId: "u_ada" }, scope: "team", audience: "member", userId: "u_ada" });
  assert.deepEqual(items.map((item) => item.reason), ["owner"]);
  assert.equal(w.receipts().length, 0);
});

test("off, a position is not asked, and says so; turned off later, resolving still clears what was asked", { skip }, async () => {
  for (const env of [{}, { CONTEXT_ORG_CORE: "on" }, { CONTEXT_COMMENT_ROLES: "on" }, { CONTEXT_ORG_CORE: "on", CONTEXT_COMMENT_ROLES: "off" }]) {
    const w = await world({ env });
    await w.add("@kim", "@role:pos-3 look");
    assert.equal((await w.check("atlas")).length, 0, JSON.stringify(env));
    assert.equal(w.receipts().length, 0);
    assert.match((await refusedMention(w.store, PLAN, "@role:pos-3 look")).content[0].text, /can't ask a position in this workspace yet/);
  }
  const env = { ...ON };
  const w = await world({ env });
  const thread = await w.add("@kim", "@role:pos-3 look");
  const later = await world({ env });
  assert.notEqual(later.sql, w.sql);
  w.inner.commentRoles.resolved(PLAN_ID, thread, Date.now());
  assert.equal(w.receipts()[0].kind, "resolve");
});
