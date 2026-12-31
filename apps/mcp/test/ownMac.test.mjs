// The owner's own Mac over the relay: who it answers, what it takes, and what is said when it is not there.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DEVICE_HEADER } from "../src/workspaceStore/deviceRelay.js";
import { ownIdentity, readerOf } from "../src/http/ownMac.js";
import { localWorld, NAME, PEOPLE } from "./localWorld.mjs";

const LIST = { op: "list" };
const NOTE = { op: "create", name: "secret.md", kind: "note", private: true, markdown: "the hidden words" };
const said = async (response) => ({ status: (await response).status, body: await (await response).json() });
const asleep = (mac, seen) => ({ status: 503, body: { error: "mac_asleep", mac, seen } });

async function awake() {
  const world = localWorld();
  assert.equal((await world.connect()).status, 200);
  return world;
}

test("the owner's own app reads, writes and searches through the computer", async () => {
  const w = await awake();
  const made = (await said(w.app(NOTE))).body.result;
  assert.equal((await said(w.app({ op: "read", id: made.id }))).body.result.markdown, "the hidden words");
  assert.equal((await said(w.app({ op: "query", text: "hidden" }))).body.result[0].id, made.id);
  assert.equal((await said(w.app({ op: "find", path: "secret.md" }))).body.result.id, made.id);
  const save = { op: "save", id: made.id, expected: 1, markdown: "new" };
  assert.equal((await w.app(save)).status, 200);
  assert.deepEqual(await said(w.app(save)), { status: 409, body: { error: "conflict" } });
});

test("the owner's whole computer answers the owner's own connection alone", async () => {
  const w = await awake();
  await w.app(NOTE);
  const before = w.mac.asked.length;
  assert.deepEqual(await said(w.app(LIST, "stranger")), { status: 403, body: { error: "forbidden" } });
  // Everybody else is held to what they may open, a team-only connection of the owner's own among them: nothing yet.
  for (const [who, grant] of [["editor", {}], ["member", {}], ["partner", {}], ["owner", { scopes: ["context:read", "context:write"] }]]) {
    assert.deepEqual(await said(w.app(LIST, who, { grant })), { status: 200, body: { result: [] } }, who);
  }
  for (const grant of [{ clientId: "mcp_third_party" }, { clientId: "context_tex_machine_run" }]) {
    assert.equal((await w.app(LIST, "owner", { grant })).status, 403, JSON.stringify(grant));
  }
  assert.equal((await w.app(NOTE, "owner", { grant: { scopes: ["context:read", "context:private"] } })).status, 403);
  assert.equal(w.mac.asked.length, before);
});

test("a chat, a bot's helper and a bounded run never reach the owner's computer, whatever scopes they hold", () => {
  const session = { actorUserId: "owner", actorClientId: "context_console", grantScopes: ["context:read", "context:write", "context:private"], workspaces: PEOPLE.owner };
  assert.deepEqual(ownIdentity(session, "ws_local"), { own: true, workspace: "ws_local", actor: "owner", person: "ws_owner" });
  const mine = session;
  assert.deepEqual(readerOf(mine, "ws_local"), { role: "owner", private: true, canWrite: true, names: [] });
  // Tex, and every bot, has a client of its own.
  for (const actorClientId of ["context_texts", "context_texts_group", "context_routines", undefined]) {
    assert.equal(readerOf({ ...mine, actorClientId }, "ws_local"), null);
    assert.equal(ownIdentity({ ...mine, actorClientId }, "ws_local"), null);
  }
  for (const fact of [{ room: {} }, { texChatId: "a" }, { helper: {} }, { seatRun: {} }, { actorClientId: "context_tex_machine_run" }, { actorUserId: null }]) {
    assert.equal(ownIdentity({ ...session, ...fact }, "ws_local"), null, JSON.stringify(fact));
    assert.equal(readerOf({ ...mine, ...fact }, "ws_local"), null, JSON.stringify(fact));
  }
  for (const fact of [{ hosting: undefined }, { people: [] }, { homeOnly: true }, { setupOnly: true }, { askerOwn: true }]) {
    const workspaces = PEOPLE.owner.map((row) => (row.hosting === "local" ? { ...row, ...fact } : row));
    assert.equal(ownIdentity({ ...session, workspaces }, "ws_local"), null, JSON.stringify(fact));
    assert.equal(readerOf({ ...mine, workspaces }, "ws_local"), null, JSON.stringify(fact));
  }
});

test("a workspace that is not on a computer, and one not reached, are the same refusal", async () => {
  const w = await awake();
  for (const workspaceId of ["ws_cloud", "ws_owner", "ws_elsewhere"]) {
    assert.deepEqual(await said(w.app(LIST, "owner", { workspaceId })), { status: 403, body: { error: "forbidden" } });
  }
  assert.equal((await w.app(LIST, "owner", { workspaceId: "../x" })).status, 400);
});

test("only the desktop app, for an owner, on a live grant, may be the computer", async () => {
  const w = localWorld();
  for (const [who, extra] of [
    ["member", {}], ["editor", {}], ["stranger", {}],
    ["owner", { grant: { clientDesktopShell: false } }], ["owner", { grant: { clientId: "context_console" } }],
    ["owner", { grant: { scopes: ["context:read", "context:write"] } }], ["owner", { grant: { grantId: "grant_revoked" } }],
  ]) assert.equal((await w.connect(who, extra)).status, 403, `${who} ${JSON.stringify(extra)}`);
  // One its sign-in doesn't say is on a Mac yet: not opened, and told to try again, since after a 403 the Mac rests five minutes.
  assert.equal((await w.connect("owner", { headers: { "x-workspace-id": "ws_cloud" } })).status, 503);
  assert.equal((await w.connect("member", { headers: { "x-workspace-id": "ws_cloud" } })).status, 403);
  assert.equal(w.sockets().length, 0);
  // A caller's own routing header is dropped on the way, and a Mac app that dials for one reader is told no.
  await w.connect("partner", { headers: { [DEVICE_HEADER]: JSON.stringify({ own: true, actor: "owner" }) } });
  assert.equal(w.sockets()[0].data.actor, "partner");
  assert.equal((await w.connect("owner", { headers: { "x-device-access": "read" } })).status, 403);
});

test("a revoked grant stops the next request and closes the computer's socket", async () => {
  const w = await awake();
  w.config.live.clear();
  assert.deepEqual(await said(w.app(LIST)), asleep(NAME, true));
  assert.equal(w.mac.asked.length, 0);
  assert.equal(w.sockets()[0].code, 4403);
});

test("a file crosses in pieces, each inside one command, and only for the owner who may write", async () => {
  const w = await awake();
  const bytes = Buffer.alloc(700 * 1024, 7);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const piece = (at) => ({ op: "file_piece", hash, size: bytes.length, at, data: bytes.subarray(at, at + 512 * 1024).toString("base64") });
  const readOnly = { grant: { scopes: ["context:read", "context:private"] } };
  assert.equal((await w.app(piece(0), "owner", readOnly)).status, 403);
  assert.deepEqual((await said(w.app(piece(0)))).body, { result: { have: 512 * 1024 } });
  assert.deepEqual((await said(w.app(piece(512 * 1024)))).body, { result: { have: bytes.length } });
  const keep = { op: "file_keep", hash, size: bytes.length };
  assert.equal((await w.app({ ...keep, attachment: "paste-1.png" }, "owner", readOnly)).status, 403);
  assert.equal((await w.app({ ...keep, attachment: "paste-1.png" })).status, 200);
  const made = (await said(w.app({ ...keep, name: "film.mov" }))).body.result;
  assert.equal(made.kind, "file");
  for (const which of [{ attachment: "paste-1.png" }, { id: made.id }]) {
    const parts = [];
    for (const at of [0, 512 * 1024]) parts.push(Buffer.from((await said(w.app({ op: "file_read", ...which, at }, "owner", readOnly))).body.result.data, "base64"));
    assert.ok(Buffer.concat(parts).equals(bytes));
  }
  const before = w.mac.asked.length;
  for (const command of [
    { op: "file_read" }, { op: "file_read", id: made.id, attachment: "a.png" }, { op: "file_read", attachment: "../secret" }, { op: "file_read", id: made.id, at: -1 },
    { ...piece(0), data: "A".repeat(700_000) }, { ...piece(0), hash: "../x" }, { ...piece(0), size: 26 * 1024 * 1024 }, { ...piece(0), data: "<svg>" },
    keep, { ...keep, name: "a", id: made.id, expected: 1 }, { ...keep, id: made.id }, { ...keep, attachment: "a/b.png" }, { ...keep, attachment: "a.png", name: "b" },
  ]) assert.equal((await w.app(command)).status, 400, JSON.stringify(command).slice(0, 90));
  assert.equal(w.mac.asked.length, before);
  // Nothing here is open to anybody else yet, and no note they may read names the picture.
  for (const who of ["member", "editor", "partner"]) {
    for (const which of [{ attachment: "paste-1.png" }, { id: made.id }]) {
      assert.equal((await w.app({ op: "file_read", ...which }, who)).status, 404, who);
    }
    assert.equal((await w.app(piece(0), who)).status, 403, who);
    assert.equal((await w.app({ ...keep, attachment: "paste-1.png" }, who)).status, 403, who);
    assert.equal((await w.app({ ...keep, name: "mine.mov" }, who)).status, 403, who);
  }
});

test("how rows are drawn crosses to the computer, for whoever may write there, and only in its own shape", async () => {
  const w = await awake();
  const made = async (name) => (await said(w.app({ op: "create", kind: "folder", name }))).body.result.id;
  const [a, b] = [await made("a"), await made("b")];
  const changes = [{ op: "arrange", ids: [b, a] }, { op: "sort", sort: "custom" }, { op: "sort", id: a, sort: "name-desc", inside: true }, { op: "icon", id: a, icon: "🍳" }];
  const readOnly = { grant: { scopes: ["context:read", "context:private"] } };
  for (const command of changes) {
    assert.equal((await w.app(command, "owner", readOnly)).status, 403, command.op);
    assert.equal((await w.app(command)).status, 200, command.op);
    // Nothing here is open to them, and the top is its owners'.
    for (const who of ["member", "editor"]) assert.ok([403, 404].includes((await w.app(command, who)).status), `${who} ${command.op}`);
  }
  const { result } = (await said(w.app({ op: "looks" }, "owner", readOnly))).body;
  assert.deepEqual(result, { sort: "custom", icons: [{ path: "a", icon: "🍳" }] });
  assert.deepEqual((await said(w.app({ op: "looks" }, "member"))).body.result.icons, []);
  const before = w.mac.asked.length;
  for (const command of [
    { op: "arrange" }, { op: "arrange", ids: "a" }, { op: "arrange", ids: [""] }, { op: "arrange", ids: Array(501).fill("a") }, { op: "arrange", ids: [], path: "a" },
    { op: "sort" }, { op: "sort", sort: "sideways" }, { op: "sort", sort: null, inside: "yes" }, { op: "icon", id: a }, { op: "icon", id: a, icon: "" },
    { op: "icon", id: a, icon: "x".repeat(67) }, { op: "icon", icon: "🍳" }, { op: "looks", id: a },
  ]) assert.equal((await w.app(command)).status, 400, JSON.stringify(command).slice(0, 90));
  assert.equal(w.mac.asked.length, before);
});

test("commands that could destroy a note or say more than they mean are refused before the computer", async () => {
  const w = await awake();
  for (const command of [
    { op: "delete", id: "a", expected: 1 }, { op: "reindex" }, { op: "restore", id: "a", expected: 1, revision: 1 }, null, "list", [],
    { op: "list", path: "/etc" }, { op: "save", id: "a", markdown: "x" }, { op: "save", id: "a", expected: 0, markdown: "x" },
    { op: "read", id: "" }, { op: "create", name: "a", kind: "link" }, { op: "find" }, { op: "__proto__" },
  ]) assert.equal((await w.app(command)).status, 400, JSON.stringify(command));
  assert.equal((await w.app({ ...NOTE, markdown: "x".repeat(1_000_001) })).status, 413);
  assert.equal(w.mac.asked.length, 0);
});

test("a computer that went to sleep is named at once, and nothing waits for it", async () => {
  const w = await awake();
  w.config.time += 61_000;
  assert.deepEqual(await said(w.app(LIST)), asleep(NAME, true));
  assert.equal(w.sockets()[0].code, 4410);
  assert.equal(w.mac.asked.length, 0);
  assert.equal((await w.connect()).status, 200);
  assert.equal((await w.app(LIST)).status, 200);
});

test("a computer that goes away mid-read is asleep; mid-change it says the change may have landed", async () => {
  for (const [command, expected] of [[LIST, asleep(NAME, true)], [NOTE, { status: 504, body: { error: "mac_uncertain" } }]]) {
    const w = await awake();
    w.config.silent = true;
    assert.deepEqual(await said(w.app(command)), expected);
    const started = performance.now();
    assert.deepEqual(await said(w.app(NOTE)), asleep(NAME, true));
    assert.ok(performance.now() - started < 50, "a second call does not wait");
  }
  const closed = await awake();
  closed.config.onCommand = (_command, ws, relay) => (relay.closed(ws), (ws.readyState = 3), "gone");
  assert.deepEqual(await said(closed.app(NOTE)), { status: 504, body: { error: "mac_uncertain" } });
});

test("a newer computer takes over, and one account's computer never displaces another's", async () => {
  const w = await awake();
  await w.connect("partner", { headers: { "x-device-name": "Other" } });
  assert.equal(w.sockets()[0].readyState, 1);
  await w.connect();
  assert.deepEqual(w.sockets().map((ws) => ws.readyState), [3, 1, 1]);
  assert.equal((await w.app(LIST)).status, 200);
});

test("the relay keeps the computer's name and nothing that passed through it, and logs nothing", async (t) => {
  const lines = [];
  for (const level of ["log", "info", "warn", "error"]) t.mock.method(console, level, (...words) => lines.push(words.join(" ")));
  const w = await awake();
  await w.app(NOTE);
  await w.tool("fetch", { id: "secret.md" });
  assert.deepEqual([...w.objectNamed("workspace:ws_local").held], [["ownMac:owner", { name: NAME }]]);
  assert.equal(w.objectNamed("workspace:ws_local").kept(), 0);
  assert.doesNotMatch(JSON.stringify(w.sockets().map((ws) => ws.data)) + lines.join("\n"), /hidden|secret/);
});
