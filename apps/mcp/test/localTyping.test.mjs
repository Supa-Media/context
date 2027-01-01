// Typing together in a note kept on somebody's computer: the document, the room and each keystroke, held to what that
// computer says each person may do.
import "./stubSessions.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { authorizeLocalRelay, handleLocalCollaboration, localRoomFor } from "../src/live/localTyping.js";
import { authorizeLiveRelay, presenceClientKey } from "../src/live/relayAuthorization.js";
import { handlePresence } from "../src/live/presenceRoute.js";
import worker from "../src/index.js";
import { createRoomNamespaceStub, fakeRoomRuntime, PresenceRoom, withFakeWebSocketPair } from "./presence/fixtures.mjs";
import { localWorld, PEOPLE } from "./localWorld.mjs";

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const TOKEN = (who) => `cat_${who}_${"0".repeat(32)}`;

async function world() {
  const w = localWorld();
  await w.connect();
  const rooms = createRoomNamespaceStub();
  w.env.PRESENCE_ROOM = rooms;
  const made = async (command) => (await (await w.app(command)).json()).result;
  const folder = await made({ op: "create", kind: "folder", name: "team" });
  const note = await made({ op: "create", kind: "note", name: "plan.md", parent: folder.id, markdown: "one two" });
  const secret = await made({ op: "create", kind: "note", name: "secret.md", markdown: "hidden" });
  const share = (who) => w.app({ op: "share", id: folder.id, kind: "folder", base: "team", people: [], expected: 0, ...who });
  assert.equal((await share()).status, 200);
  const ask = async (body, who = "owner", grant = {}) => {
    const request = new Request("https://gateway.test/collaboration", { method: "POST", body: JSON.stringify(body) });
    const response = await handleLocalCollaboration(request, w.env, await w.session(who, { grant }), null);
    return { status: response.status, body: await response.json() };
  };
  const text = async () => (await made({ op: "read", id: note.id })).markdown;
  const commits = () => rooms.calls.splice(0).filter((call) => call.url.endsWith("/committed")).map((call) => ({ name: call.name.replace("enam:", ""), ...JSON.parse(call.body) }));
  return { ...w, ask, note, secret, text, rooms, commits, made };
}
function editor({ documentId, update }) {
  const doc = new Y.Doc({ gc: false });
  Y.applyUpdate(doc, Buffer.from(update, "base64"));
  return (run) => {
    const before = Y.encodeStateVector(doc);
    run(doc.getText("note"));
    return { path: "team/plan.md", documentId, update: b64(Y.encodeStateAsUpdate(doc, before)) };
  };
}
const PLAN = { path: "team/plan.md" };

test("the owner and an editor type in one note at once, and the room is told without the note's name", async () => {
  const w = await world();
  const opened = await w.ask(PLAN);
  assert.equal(opened.status, 200);
  const theirs = (await w.ask(PLAN, "editor")).body;
  assert.equal(theirs.documentId, opened.body.documentId);
  w.commits();
  const mine = editor(opened.body)((text) => text.insert(0, "A "));
  const other = editor(theirs)((text) => text.insert(text.length, " B"));
  assert.equal((await w.ask(mine)).status, 200);
  const last = await w.ask(other, "editor");
  assert.equal(last.body.text, "A one two B");
  assert.equal(await w.text(), "A one two B");
  const told = w.commits();
  assert.deepEqual(told.map(({ name }) => name), Array(2).fill(`ws_local/${w.note.id}`));
  assert.equal(told[1].etag, last.body.etag);
  assert.equal(JSON.stringify([told, w.rooms.calls]).includes("plan"), false);
});

test("a viewer reads and is refused in words, and a note closed to somebody is not there at all", async () => {
  const w = await world();
  const seen = await w.ask(PLAN, "member");
  assert.equal(seen.body.text, "one two");
  const typed = editor(seen.body)((text) => text.insert(0, "no "));
  const refused = await w.ask(typed, "member");
  assert.deepEqual([refused.status, refused.body.code], [403, "VIEW_ONLY"]);
  // Typing that changes no words yet would wait in the document for an editor's next save.
  const ahead = editor(seen.body);
  ahead((text) => text.insert(0, "x"));
  const waiting = ahead((text) => text.insert(1, "EVIL"));
  assert.equal((await w.ask(waiting, "member")).status, 403);
  assert.equal((await w.ask({ path: PLAN.path, replacement: { expectedEtag: seen.body.etag, text: "one two" } }, "member")).status, 403);
  assert.equal((await w.ask(waiting, "owner", { scopes: ["context:read", "context:private"] })).status, 403);
  assert.equal((await w.ask(PLAN)).status, 200);
  assert.equal((await w.ask(typed, "owner", { scopes: ["context:read", "context:private"] })).status, 403);
  assert.equal(await w.text(), "one two");
  for (const path of ["secret.md", "nothing.md"]) {
    assert.deepEqual(await w.ask({ path }, "editor"), { status: 404, body: { error: "not_found" } });
  }
  // Its document names it as well as its path does, and lets in no more.
  const secret = (await w.ask({ path: "secret.md" })).body;
  const sneaked = editor(secret)((text) => text.insert(0, "x"));
  assert.equal((await w.ask({ ...sneaked, path: "nothing.md" }, "editor")).status, 404);
  for (const grant of [{ clientId: "context_texts" }]) {
    assert.notEqual((await w.ask(PLAN, "owner", grant).catch(() => ({ status: 403 }))).status, 200);
  }
});

test("no app may send that computer a document of its own making", async () => {
  const w = await world();
  const forged = { op: "together_save", id: w.note.id, expected: 1, from: 0, etag: "c2.x.r", document: "x", record: "{}" };
  for (const command of [forged, { op: "together_read", id: w.note.id }]) {
    for (const who of ["owner", "editor"]) assert.equal((await w.app(command, who)).status, 400);
  }
  const asked = w.mac.asked.map(({ command }) => command.op);
  assert.equal(asked.some((op) => op.startsWith("together")), false);
});

test("typing sent after the note was moved finds it, and a save from elsewhere is told and kept", async () => {
  const w = await world();
  const opened = (await w.ask(PLAN)).body;
  const typed = editor(opened)((text) => text.insert(0, "A "));
  assert.equal((await w.app({ op: "move", id: w.note.id, expected: 1, parent: null, name: "moved.md" })).status, 200);
  assert.equal((await w.ask(typed)).body.text, "A one two");
  w.commits();
  const { node } = await w.made({ op: "read", id: w.note.id });
  await w.app({ op: "save", id: w.note.id, expected: node.version, markdown: "A one two three" });
  assert.deepEqual(w.commits(), [{ name: `ws_local/${w.note.id}`, documentId: "changed", etag: "changed" }]);
  assert.equal((await w.ask({ path: "moved.md" })).body.text, "A one two three");
});

test("the computer's own window says what it typed, and nobody else may", async () => {
  const w = await world();
  const typed = { op: "touched", kind: "typed", id: w.note.id, document: "doc", etag: "c2.doc.r1" };
  assert.equal((await w.app(typed)).status, 200);
  assert.deepEqual(w.commits(), [{ name: `ws_local/${w.note.id}`, documentId: "doc", etag: "c2.doc.r1" }]);
  assert.equal((await w.app(typed, "editor")).status, 403);
  assert.equal((await w.app({ ...typed, etag: undefined })).status, 400);
  assert.deepEqual(w.commits(), []);
});

test("asleep, too old or too large is said as it is, and typing is never taken for saved", async () => {
  const w = await world();
  const opened = (await w.ask(PLAN)).body;
  const long = editor(opened)((text) => text.insert(0, "x".repeat(1_000_000)));
  assert.equal((await w.ask(long)).status, 413);
  assert.equal((await w.ask({ path: "team/plan.excalidraw.md" })).status, 404);
  w.config.silent = true;
  const typed = editor(opened)((text) => text.insert(0, "A "));
  assert.equal((await w.ask(typed)).body.error, "mac_asleep");
  assert.equal((await w.ask(typed, "editor")).status, 503);
});

test("the room lets in who may read the note now, for the document it has", async () => {
  const w = await world();
  const { documentId } = (await w.ask(PLAN)).body;
  const room = async (who, path = PLAN.path, document = documentId, grant = {}) => {
    const answer = await localRoomFor(w.env, await w.session(who, { grant }), path, document);
    return answer.refused?.status ?? [answer.node.id, answer.canWrite];
  };
  assert.deepEqual(await room("owner"), [w.note.id, true]);
  assert.deepEqual(await room("editor"), [w.note.id, true]);
  assert.deepEqual(await room("member"), [w.note.id, false]);
  assert.deepEqual(await room("owner", PLAN.path, documentId, { scopes: ["context:read", "context:private"] }), [w.note.id, false]);
  assert.equal(await room("editor", "secret.md"), 404);
  assert.equal(await room("owner", PLAN.path, "another"), 409);
  // The older room keeps the words typed in it.
  assert.equal(await room("owner", PLAN.path, null), 404);
});

test("a keystroke reaches who may read the note at that moment", async () => {
  const w = await world();
  const { documentId } = (await w.ask(PLAN)).body;
  const ALL = ["context:read", "context:write", "context:private"];
  const row = (who, grantId = `grant_${who}`) => {
    const { workspaceId, role, kind, grantedNames } = PEOPLE[who].find((held) => held.hosting === "local");
    return { grantId, userId: who, workspaceId, role, kind, scopes: ALL, grantedNames };
  };
  const recipients = [["a", "editor"], ["b", "member"], ["c", "owner"], ["d", "gone"]].map(([id, who]) => ({ id, grantId: `grant_${who}` }));
  const rows = [row("editor"), row("member"), row("owner"), null];
  const asked = async (who, noteId = w.note.id, document = documentId) => {
    const answer = await authorizeLocalRelay(w.env, await w.session(who), { noteId, documentId: document, recipients, rows });
    return [answer.sender, [...answer.recipients].sort().join("")];
  };
  assert.deepEqual(await asked("editor"), [true, "abc"]);
  assert.deepEqual(await asked("member"), [false, ""]);
  assert.deepEqual(await asked("owner", w.note.id, "another"), [false, ""]);
  const secret = (await w.ask({ path: "secret.md" })).body;
  assert.deepEqual(await asked("owner", w.secret.id, secret.documentId), [true, "c"]);
  assert.deepEqual(await asked("editor", w.secret.id, secret.documentId), [false, ""]);
  // Another owner's connection, or one of this owner's own that doesn't read private notes, is not that.
  assert.deepEqual(await asked("partner", w.secret.id, secret.documentId), [false, ""]);
  rows[2] = { ...rows[2], scopes: ALL.slice(0, 2) };
  assert.deepEqual(await asked("owner", w.secret.id, secret.documentId), [true, ""]);
});

test("the real routes use them: the document, the room and the relay", async () => {
  const w = await world();
  Object.assign(w.env, { CONTROL_PLANE_URL: "https://plane.test", GATEWAY_SECRET: "s".repeat(40) });
  const real = globalThis.fetch;
  const session = (who) => ({ grantId: `grant_${who}`, clientId: "context_console", actorUserId: who, defaultWorkspaceId: `ws_${who}`,
    scopes: ["context:read", "context:write", "context:private"], workspaces: PEOPLE[who], expiresAt: Date.now() + 3_600_000 });
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = await request.json().catch(() => ({}));
    if (request.url.endsWith("/gateway/session")) return Response.json({ session: session(body.accessToken.split("_")[1]) });
    if (request.url.endsWith("/by-grant")) {
      return Response.json({ sessions: body.grantIds.map((grantId) => {
        const who = grantId.slice(6);
        const held = PEOPLE[who].find((row) => row.hosting === "local");
        return { grantId, userId: who, workspaceId: "ws_local", role: held.role, kind: "shared", scopes: session(who).scopes, grantedNames: [] };
      }) });
    }
    return new Response(null, { status: 404 });
  };
  try {
    const headers = (who) => ({ Authorization: `Bearer ${TOKEN(who)}`, "Content-Type": "application/json" });
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
    const response = await worker.fetch(new Request("https://gateway.test/@studio/collaboration", { method: "POST", headers: headers("editor"), body: JSON.stringify(PLAN) }), w.env, ctx);
    assert.equal(response.status, 200);
    const { documentId } = await response.json();
    const join = (query) => handlePresence(new Request(`https://gateway.test/presence?note=team%2Fplan.md${query}`, { headers: { ...headers("member"), Upgrade: "websocket" } }), w.env, { slug: "studio", pathToken: null, origin: "https://gateway.test" });
    assert.equal((await join("")).status, 404);
    w.rooms.calls.length = 0;
    assert.equal((await join(`&collaboration=2&documentId=${documentId}`)).status, 200);
    const [call] = w.rooms.calls;
    const member = JSON.parse(call.member);
    assert.deepEqual([call.name.replace("enam:", ""), member.path, member.canWrite, member.documentId], [`ws_local/${w.note.id}`, w.note.id, false, documentId]);
    assert.equal(JSON.stringify(call).includes("plan"), false);
    const relay = await authorizeLiveRelay(w.env, {
      sender: { grantId: "grant_editor", workspaceId: "ws_local", workspaceSlug: "studio", path: w.note.id, documentId, clientKey: await presenceClientKey("context_console") },
      accessToken: TOKEN("editor"), documentId, recipients: [{ id: "m", grantId: "grant_member" }],
    });
    assert.deepEqual([relay.sender, [...relay.recipients]], [true, ["m"]]);

    // Three accounts in the real room: each is told of the others, and of where each one's cursor is, a viewer's too.
    await withFakeWebSocketPair(async () => {
      const runtime = fakeRoomRuntime();
      const real = new PresenceRoom(runtime.state, w.env);
      w.env.PRESENCE_ROOM = { idFromName: (name) => name, get: () => real };
      const enter = async (who) => {
        // Node has no 101 answer, which is the one thing the room does after letting somebody in.
        await handlePresence(new Request(`https://gateway.test/presence?note=team%2Fplan.md&collaboration=2&documentId=${documentId}`, { headers: { ...headers(who), Upgrade: "websocket" } }), w.env, { slug: "studio", pathToken: null, origin: "https://gateway.test" })
          .catch((error) => assert.ok(error instanceof RangeError, error));
        return runtime.open.at(-1);
      };
      const [owner, editing, viewer] = [await enter("owner"), await enter("editor"), await enter("member")];
      assert.equal(runtime.open.length, 3);
      const others = (socket) => socket.frames().flatMap((frame) => (frame.t === "welcome" ? frame.members : frame.t === "join" ? [frame.member] : []));
      for (const socket of [owner, editing, viewer]) {
        assert.equal(others(socket).filter((one) => one.me === undefined && one.id !== socket.deserializeAttachment().id).length, 2);
      }
      for (const [from, at] of [[owner, "AQ=="], [editing, "Ag=="], [viewer, "Aw=="]]) {
        await real.webSocketMessage(from, JSON.stringify({ t: "cursor", a: at, h: at }));
        for (const to of [owner, editing, viewer].filter((one) => one !== from)) {
          const seen = to.frames().filter((frame) => frame.t === "cursor").at(-1);
          assert.deepEqual([seen?.id, seen?.h], [from.deserializeAttachment().id, at]);
        }
      }
    });
  } finally {
    globalThis.fetch = real;
  }
});
