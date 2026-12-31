/**
 * Agent Mail's live socket (`src/workspaceStore/mailRows/live.js`, `packages/shared/src/mailFrames.cjs`, SUPA-292): a
 * frame says which thread changed and never what it says, and only a reader who may see that thread's note, judged
 * when the frame is sent, gets one.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted. Judging a reader once, at `accept`, instead of on
 * each pass fails "access taken away while connected". Dropping the `sees` test in `flush` fails "a reader who may not
 * see the note". Dropping the `person` test fails "a read mark is told only to the person who read". Building the frame
 * from the whole event fails "a frame carries no words". Letting a guest through in `readerSocket.js` fails "the route
 * refuses".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { handleMailSocket } from "../src/live/mailSocketRoute.js";
import { ASKS_GATHER_MS, ASKS_REST_MS, MAIL_READER_HEADER, MAIL_SOCKET_PATH as OBJECT_PATH, mailSockets } from "../src/workspaceStore/mailRows/live.js";
import { serveMailSeen } from "../src/workspaceStore/mailRows/seen.js";
import { decodeMailClientFrame, decodeMailServerFrame, MAIL_CLOSE_NOT_SERVED, MAIL_CLOSE_REAUTH, MAIL_PROTOCOL, MAIL_SOCKET_PATH, mailChangeFrame } from "../../../packages/shared/src/mailFrames.cjs";
import { seedSeats } from "./orgSeats.mjs";
import { ticketNamespace, ticketProtocols } from "./liveTicketFixture.mjs";
import { HR_NOTE, HR_THREAD, mailWorld, TEAM_NOTE, TEAM_THREAD } from "./mailRowsWorld.mjs";

function fakeSocket() {
  return {
    sent: [],
    closed: null,
    readyState: 1,
    attachment: null,
    send(frame) {
      if (this.readyState !== 1) throw new Error("closed");
      this.sent.push(JSON.parse(frame));
    },
    close(code, reason) {
      this.closed = { code, reason };
      this.readyState = 3;
    },
    serializeAttachment(value) {
      this.attachment = structuredClone(value);
    },
    deserializeAttachment() {
      return this.attachment;
    },
  };
}

const NOW = 1_000_000;

/** The object's rows, rules and members are real (`mailRowsWorld.mjs`); only the sockets and the asks' count are fakes. */
function world(options) {
  const mail = mailWorld(options);
  const accepted = [];
  const state = { acceptWebSocket: (ws) => accepted.push(ws), getWebSockets: () => accepted.filter((ws) => ws.readyState === 1) };
  const held = { counts: { ada: { you: 1, directs: 2, team: 3 } }, now: NOW, waits: [] };
  const make = () =>
    mailSockets(state, mail.sql, mail.store, {
      now: () => held.now,
      pair: () => [fakeSocket(), fakeSocket()],
      schedule: (run, ms) => held.waits.push([run, ms]),
      upgraded: (client) => ({ status: 101, webSocket: client }),
      counts: (_store, _judge, { userId }) => held.counts[userId] ?? null,
    });
  let live = make();
  mail.store.mailRows?.changes.listen((change) => live.changed(change));
  const accept = (reader) => live.accept(new Request("https://x/mail", { headers: { [MAIL_READER_HEADER]: JSON.stringify(reader) } }));
  const open = (userId, { watch = true, ...over } = {}) => {
    accept({ scope: "team", groups: [], deadline: NOW * 2, userId, ...over });
    const ws = accepted.at(-1);
    if (watch) live.message(ws, JSON.stringify({ t: "watch" }));
    return ws;
  };
  const gather = (change = {}) => mail.store.mailRows.changes.changed({ note_id: TEAM_NOTE, chat: "pos-1--pos-4", threads: [TEAM_THREAD], at: 900_000, what: "message", ...change });
  const tell = (change) => {
    gather(change);
    live.flush();
  };
  return { ...mail, held, accept, open, gather, tell, live: () => live, wake: () => (live = make()) };
}
/** A change in the note held back to `hr`. */
const HELD_BACK = { note_id: HR_NOTE, chat: "pos-2--pos-3", threads: [HR_THREAD] };
const mailOf = (ws) => ws.sent.filter((frame) => frame.t === "mail");
const asksOf = (ws) => ws.sent.filter((frame) => frame.t === "asks").map((frame) => frame.counts);

test("a reader who may see the note is told which thread changed; one who may not is told nothing", () => {
  const w = world();
  const [ada, lin] = [w.open("ada"), w.open("lin")];
  w.tell({ ...HELD_BACK, what: "state" });
  assert.deepEqual(mailOf(ada), [{ t: "mail", chat: "pos-2--pos-3", thread: HR_THREAD, at: 900_000, what: "state" }]);
  assert.deepEqual(mailOf(lin), [], "a reader who may not see the note gets no frame");
  assert.equal(lin.closed, null);
  w.tell({});
  assert.equal(mailOf(lin).length, 1);
});

test("a page that reads as its person is told of a note the rows name them on, and another page of theirs isn't", () => {
  const w = world();
  w.store.members.rowGrants = { held: (member) => ({ names: member.userId === "lin" ? ["@hr"] : [], unsure: [] }), names: (_member, tokens) => tokens };
  const [asLin, bare, odd] = [w.open("lin", { asPerson: true }), w.open("lin"), w.open("lin", { asPerson: "yes" })];
  w.tell({ ...HELD_BACK, what: "state" });
  assert.deepEqual([asLin, bare, odd].map((ws) => mailOf(ws).length), [1, 0, 0]);
});

test("a line in two bots' older note names the chat the page shows it in, for the reader it is told to", () => {
  const w = world();
  const olderNote = "0199b000-0000-7000-8000-0000000000a3";
  w.store.rows.put([{ id: "r3", noteId: olderNote, path: "inbox/mail/direct/bot-atlas--bot-river.md", kind: "file", storageKey: `notes/${olderNote}.md`, etag: "e3", at: 1 }]);
  const seat = (id, actor, parent) => ({ id, kind: "bot", actor, parent, title: id, areas: [], path: `organization/positions/${id}.md` });
  seedSeats(w.sql, [seat("pos-2", "atlas", null), seat("pos-3", "river", "pos-2")]);
  const ada = w.open("ada");
  w.tell({ note_id: olderNote, chat: "bot-atlas--bot-river", threads: [`${olderNote}:t_1a2b`] });
  assert.deepEqual(mailOf(ada).map((frame) => frame.chat), ["pos-2--pos-3"]);
});

test("access taken away while connected stops the frames at once, even for a change already gathered", () => {
  const ways = {
    "the note's own setting": (w) => w.rules({ hr: "private" }),
    "leaving the group it is held back to": (w) => w.regroup("ada", "editor", []),
  };
  for (const [way, take] of Object.entries(ways)) {
    const w = world();
    const ada = w.open("ada");
    w.tell(HELD_BACK);
    assert.equal(mailOf(ada).length, 1, way);
    w.gather({ ...HELD_BACK, at: 900_001 });
    take(w);
    w.live().flush();
    assert.equal(mailOf(ada).length, 1, `${way}: judged when the frame is sent, not when the mail was saved or the socket opened`);
    assert.equal(ada.closed, null, "still a member, so still connected");
    // And after the object slept and woke.
    w.wake();
    w.tell({ ...HELD_BACK, at: 900_002 });
    assert.equal(mailOf(ada).length, 1, way);
    w.tell({});
    assert.equal(mailOf(ada).length, 2, "what they may still see still comes");
  }
});

test("a group name the client's grant still carries does not outlive the person's place in the group", () => {
  const w = world();
  w.regroup("ada", "editor", []);
  const ada = w.open("ada", { groups: ["@hr"] });
  w.tell(HELD_BACK);
  assert.deepEqual(mailOf(ada), []);
});

test("someone removed from the workspace has their socket closed, on the recheck or the next change", () => {
  for (const next of [(w) => w.live().recheck(), (w) => w.tell({})]) {
    const w = world();
    const lin = w.open("lin");
    w.leave("lin");
    next(w);
    assert.equal(lin.closed.code, MAIL_CLOSE_REAUTH);
    assert.deepEqual(mailOf(lin), []);
  }
  const w = world();
  w.leave("lin");
  const late = w.open("lin");
  assert.equal(late.closed.code, MAIL_CLOSE_REAUTH);
  assert.equal(world().open(undefined).closed.code, MAIL_CLOSE_REAUTH, "a socket that names nobody");
});

test("a frame carries no words, whatever the caller hands over", () => {
  const w = world();
  const ada = w.open("ada");
  w.tell({ text: "the salary is 90", topic: "Pay", from: "@lin", to: "@ada", path: "inbox/mail/direct/pos-1--pos-4.md", excerpt: "the salary" });
  assert.deepEqual(Object.keys(mailOf(ada)[0]).sort(), ["at", "chat", "t", "thread", "what"]);
  assert.doesNotMatch(JSON.stringify(ada.sent), /salary|Pay|@lin|inbox/);
  assert.doesNotMatch(mailChangeFrame({ chat: "c", thread: "n:t_1", at: 1, what: "message", text: "the salary", topic: "Pay" }), /salary|Pay/);
  assert.equal(mailChangeFrame({ chat: "c", thread: "n:t_1", at: "the salary", what: "message" }), null);
  assert.equal(mailChangeFrame({ chat: "c", thread: "n:t_1", at: 1, what: "the salary" }), null);
});

test("a read mark is told only to the person who read, on each of their devices", () => {
  const w = world();
  const [phone, laptop, lin] = [w.open("ada"), w.open("ada"), w.open("lin")];
  const { fields, judge } = w.judged("ada");
  serveMailSeen(w.store, { ...fields, thread: TEAM_THREAD, at: 500 }, judge);
  w.live().flush();
  assert.equal(mailOf(phone).length, 1);
  assert.equal(mailOf(laptop).length, 1);
  assert.deepEqual(mailOf(lin), [], "nobody learns what someone else has read");
  w.tell({ what: "seen" });
  assert.equal(mailOf(phone).length, 1, "a read mark that names nobody is told to nobody");
});

test("a burst on one thread is one frame, and each thread and kind has its own", () => {
  const w = world();
  const ada = w.open("ada");
  const change = { note_id: TEAM_NOTE, chat: "c", threads: [TEAM_THREAD], what: "message" };
  w.live().changed({ ...change, at: 1 });
  w.live().changed({ ...change, at: 2 });
  w.live().changed({ ...change, at: 3, threads: [TEAM_THREAD, `${TEAM_NOTE}:t_0b0b`], what: "state" });
  w.live().flush();
  assert.deepEqual(mailOf(ada).map((frame) => [frame.thread, frame.what, frame.at]), [[TEAM_THREAD, "message", 2], [TEAM_THREAD, "state", 3], [`${TEAM_NOTE}:t_0b0b`, "state", 3]]);
});

test("asks are counted soon after a quiet spell, then once in a rest however much changes", () => {
  const w = world();
  const ada = w.open("ada");
  const due = () => w.held.waits.filter(([run]) => run === w.live().flushAsks);
  w.tell();
  w.tell();
  assert.deepEqual(due().map(([, ms]) => ms), [ASKS_GATHER_MS], "one count waits, and not for long");
  w.held.counts.ada = { you: 5, directs: 2, team: 3 };
  w.held.now += ASKS_GATHER_MS;
  w.live().flushAsks();
  assert.equal(asksOf(ada).at(-1).you, 5);
  w.held.now += 2_000;
  w.tell();
  assert.deepEqual(due().map(([, ms]) => ms), [ASKS_GATHER_MS, ASKS_REST_MS - 2_000], "the next waits out the rest");
  w.held.now += ASKS_REST_MS * 3;
  w.live().flushAsks();
  w.held.now += ASKS_REST_MS * 3;
  w.tell();
  assert.equal(due().at(-1)[1], ASKS_GATHER_MS, "after a quiet spell it is soon again");
});

test("the number of asks is sent on watch, and again only when it moved for that person", () => {
  const w = world();
  const [ada, lin] = [w.open("ada"), w.open("lin")];
  assert.deepEqual(asksOf(ada), [{ you: 1, directs: 2, team: 3 }]);
  assert.deepEqual(asksOf(lin), [], "no count, no frame");
  w.live().flushAsks();
  assert.equal(asksOf(ada).length, 1);
  w.held.counts.ada = { you: 0, directs: 2, team: 3 };
  w.live().flushAsks();
  assert.deepEqual(asksOf(ada).at(-1), { you: 0, directs: 2, team: 3 });
});

test("a socket that has not asked to watch is sent nothing but its pong", () => {
  const w = world();
  const ada = w.open("ada", { watch: false });
  w.tell({});
  w.live().flushAsks();
  assert.deepEqual(ada.sent, []);
  w.live().message(ada, JSON.stringify({ t: "ping" }));
  assert.deepEqual(ada.sent, [{ t: "pong" }]);
});

test("where mail is not served live the page is told so, on opening and when it is switched off", () => {
  const w = world();
  const ada = w.open("ada");
  w.store.rows.setHome("bucket");
  w.live().recheck();
  assert.deepEqual(ada.sent.at(-1), { t: "not_served" });
  assert.equal(ada.closed.code, MAIL_CLOSE_NOT_SERVED);
  const late = w.open("ada", { watch: false });
  assert.deepEqual(late.sent, [{ t: "not_served" }]);
  assert.equal(late.closed.code, MAIL_CLOSE_NOT_SERVED);
  // An object behind on a tree change may still show a share that was just taken back.
  w.store.rows.setHome("object");
  assert.deepEqual(w.open("ada", { watch: false, behind: true }).sent, [{ t: "not_served" }]);
});

test("with the switch off no socket is served, no table is made and nothing is waited for", () => {
  const w = world({ env: {} });
  assert.equal(w.store.mailRows, null);
  w.live().changed({ note_id: TEAM_NOTE, chat: "c", threads: [TEAM_THREAD], at: 5, what: "message" });
  w.live().recheck();
  w.live().flush();
  const ada = w.open("ada", { watch: false });
  assert.deepEqual(ada.sent, [{ t: "not_served" }]);
  assert.equal(ada.closed.code, MAIL_CLOSE_NOT_SERVED);
  assert.deepEqual(w.sql.exec("SELECT name FROM sqlite_master WHERE name LIKE 'ws_mail%'").toArray(), []);
});

test("a socket past its deadline, a bad frame and a reader the gateway did not write are refused", () => {
  const w = world();
  const old = w.open("ada", { deadline: 1_000_500 });
  w.held.now = 1_001_000;
  w.tell({});
  assert.equal(old.closed.code, MAIL_CLOSE_REAUTH);
  assert.deepEqual(mailOf(old), []);
  const bad = w.open("ada");
  w.live().message(bad, "not json");
  assert.equal(bad.closed.code, 1008);
  assert.equal(w.live().accept(new Request("https://x/mail")).status, 400);
  assert.equal(w.accept({ scope: "owner", groups: [], deadline: 1 }).status, 400);
});

test("a socket that failed to send never keeps another from hearing", () => {
  const w = world();
  const [first, second] = [w.open("ada"), w.open("ada")];
  first.send = () => {
    throw new Error("gone");
  };
  w.tell({});
  assert.equal(mailOf(second).length, 1);
});

test("frames read the same on both sides", () => {
  assert.deepEqual(decodeMailClientFrame(JSON.stringify({ t: "watch", userId: "lin" })), { t: "watch" }, "a page names nobody");
  assert.equal(decodeMailClientFrame(JSON.stringify({ t: "mail" })), null);
  const change = { t: "mail", chat: "c", thread: "n:t_1", at: 5, what: "message" };
  assert.deepEqual(decodeMailServerFrame(JSON.stringify({ ...change, text: "x" })), change);
  assert.equal(decodeMailServerFrame(JSON.stringify({ t: "asks", counts: { you: 1 } })), null);
  assert.equal(decodeMailServerFrame("{"), null);
});

/* -------------------------------- the gateway's route -------------------------------- */

const TOKEN = "cat_mail_route_token_000000000000";
const session = ({ names = ["design"], scopes = ["context:read"], clientId = "context_console" } = {}) => ({
  grantId: "grant_1",
  clientId,
  actorUserId: "user_a",
  scopes,
  defaultWorkspaceId: "w1",
  workspaces: [{ workspaceId: "w1", slug: "studio", role: "member", kind: "shared", grantedNames: names }, { workspaceId: "p1", slug: "Nora", role: "owner", kind: "personal", aliases: ["nor"], grantedNames: [] }],
  expiresAt: Date.now() + 60 * 60_000,
});

function routeWorld(resolved, { behind = async () => false } = {}) {
  const forwarded = [];
  const env = {
    GATEWAY_SECRET: "s".repeat(32),
    LIVE_TICKET: ticketNamespace(),
    WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: (id) => ({ fetch: async (request) => (forwarded.push({ name: id.name, request }), { status: 101, headers: new Headers(), webSocket: "client" }) }) },
  };
  const deps = { controlPlane: { resolveSession: async () => resolved, objectBehind: behind }, upgraded: (headers, webSocket) => ({ status: 101, headers, webSocket }) };
  const ask = async (headers = {}, { socket = MAIL_SOCKET_PATH } = {}) =>
    await handleMailSocket(
      new Request("https://gateway/presence/mail", { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": await ticketProtocols(env, { token: TOKEN, socket, protocol: MAIL_PROTOCOL }), ...headers } }),
      env,
      { slug: null, pathToken: null, origin: null },
      deps,
    );
  return { env, ask, forwarded };
}

test("the route opens the grant's own workspace, with a reader it wrote itself and never the client's", async () => {
  const { ask, forwarded } = routeWorld(session());
  const forged = JSON.stringify({ scope: "private", groups: ["@hr"], deadline: 9e15, userId: "ada", handles: ["@ada"] });
  const response = await ask({ [MAIL_READER_HEADER]: forged });
  assert.equal(response.status, 101);
  assert.equal(response.headers.get("Sec-WebSocket-Protocol"), MAIL_PROTOCOL, "the ticket offered beside it is never echoed");
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].name, "workspace:w1");
  assert.equal(new URL(forwarded[0].request.url).pathname, OBJECT_PATH);
  const reader = JSON.parse(forwarded[0].request.headers.get(MAIL_READER_HEADER));
  assert.deepEqual([reader.scope, reader.groups], ["team", ["@design"]]);
  assert.deepEqual([reader.userId, reader.grantId, reader.handles], ["user_a", "grant_1", ["@nora", "@nor"]], "whose asks to count");
  assert.equal(reader.asPerson, true, "with what the object's rows give them");
  const routines = routeWorld(session({ clientId: "context_routines" }));
  await routines.ask();
  for (const { request } of routines.forwarded) assert.equal(JSON.parse(request.headers.get(MAIL_READER_HEADER)).asPerson, undefined, "a client that holds no names");
  assert.ok(reader.deadline <= Date.now() + 5 * 60_000);
  assert.equal(forwarded[0].request.headers.get("Sec-WebSocket-Protocol"), null, "the ticket never reaches the object");
});

test("the route refuses no session, a grant that cannot read, a guest, a chat, another socket's ticket and a plain GET", async () => {
  assert.equal((await routeWorld(null).ask()).status, 401);
  assert.equal((await routeWorld(session({ scopes: ["context:write"] })).ask()).status, 403);
  for (const name of ["#reads-as-guest", "#reads-as-chat"]) assert.equal((await routeWorld(session({ names: [name] })).ask()).status, 403, name);
  assert.equal((await routeWorld(session()).ask({}, { socket: "/presence/tree" })).status, 401);
  const plain = await handleMailSocket(new Request("https://gateway/presence/mail"), routeWorld(session()).env, { slug: null, pathToken: null, origin: null });
  assert.equal(plain.status, 426);
});

test("an object behind on a change is told so, and a failure to ask counts as behind", async () => {
  for (const behind of [async () => true, async () => { throw new Error("away"); }]) {
    const w = routeWorld(session(), { behind });
    await w.ask();
    assert.equal(JSON.parse(w.forwarded[0].request.headers.get(MAIL_READER_HEADER)).behind, true);
  }
});

test("a pin is told only to the person who pinned, on every device of theirs, and says no more than that", () => {
  const w = world();
  const [ada, phone, lin, idle] = [w.open("ada"), w.open("ada"), w.open("lin"), w.open("ada", { watch: false })];
  w.store.mailRows.changes.changed({ what: "pins", person: "ada" });
  w.live().flush();
  const pinsOf = (ws) => ws.sent.filter((frame) => frame.t === "pins");
  assert.deepEqual([ada, phone, lin, idle].map(pinsOf), [[{ t: "pins" }], [{ t: "pins" }], [], []]);
  assert.deepEqual(decodeMailServerFrame(JSON.stringify({ t: "pins" })), { t: "pins" });
  w.store.mailRows.changes.changed({ what: "pins" });
  w.live().flush();
  assert.equal(pinsOf(ada).length, 1, "a change with nobody named is told to nobody");
});
