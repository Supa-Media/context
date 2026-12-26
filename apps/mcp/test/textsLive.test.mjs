/**
 * TEXTS ASKED OF THE PERSON'S MAC — `communications/textsLive.js` and
 * `tools/texts.js`, through the worker and the real socket module
 * (`workspaceStore/macSockets.js`) with a made-up Mac.
 *
 *  1. Only the owner of the personal workspace, on a private connection, makes
 *     anything reach their Mac. Everyone else gets the answer they would get
 *     if there were no Mac, so they cannot tell that one is online.
 *  2. A call reaches the Mac of its own workspace and no other.
 *  3. What the Mac answered is said and not kept.
 *  4. A Mac that cannot answer is explained, and a backup already made still
 *     answers, saying that it is one.
 *
 * Fake names, numbers and credentials only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTROL_PLANE_ORIGIN,
  DATABASE_ID,
  DESCRIPTOR,
  GATEWAY_SECRET,
  S3_ENDPOINT,
  createControlPlaneStub,
  createD1Backend,
  createS3Backend,
  createWorkerCtx,
  s3Binding,
  worker,
} from "./searchProjection/fixtures.mjs";
import { BACKUP_READS_PREFIX } from "../../../packages/communications/src/backupReads.js";
import { macWorld } from "./macWorld.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const tok = (name) => `cat_live_${name}_`.padEnd(40, "0");
const T = { owner: tok("owner"), ownerTeam: tok("ownerteam"), editor: tok("editor"), sharedOwner: tok("sharedowner"), other: tok("other") };
const ADA = "+15550100100";
const CHAT = { v: 1, kind: "chat", id: "chat-ada", members: [ADA], service: "iMessage" };
const TEXT = { v: 1, kind: "message", id: "m-1", chat: "chat-ada", at: "2026-12-20T09:00:00.000Z", me: false, from: ADA, text: "the ferry leaves at noon", service: "iMessage" };
const NAMES = { [ADA]: "Ada Example" };
const ONLINE = {
  "texts.search": async () => ({ messages: [TEXT], chats: [CHAT], names: NAMES }),
  "texts.list": async () => ({ chats: [{ chat: CHAT, last: "2026-12-20T09:00:00.000Z" }], names: NAMES }),
  "texts.read": async ({ chat }) => (chat === CHAT.id ? { chat: CHAT, records: [TEXT], names: NAMES } : { chat: null, records: [], names: {} }),
};
const refusing = (code) => {
  const refuse = async () => {
    throw { code, message: "said by the Mac" };
  };
  return { "texts.search": refuse, "texts.list": refuse, "texts.read": refuse };
};

async function setUp() {
  const s3 = createS3Backend(S3_ENDPOINT);
  const d1 = createD1Backend();
  const controlPlane = createControlPlaneStub();
  const restores = [s3.install(), d1.install(), controlPlane.install()];
  const index = (databaseId) => ({ ...DESCRIPTOR, databaseId, state: "ready" });
  controlPlane.addWorkspace("ws_l_mine", "lmine", s3Binding("l-mine", index(DATABASE_ID)));
  controlPlane.addWorkspace("ws_l_other", "lother", s3Binding("l-other", index("db-l-other")));
  controlPlane.addWorkspace("ws_l_shared", "lshared", s3Binding("l-shared", index("db-l-shared")), { kind: "shared" });
  const all = ["context:read", "context:write", "context:private"];
  const grant = (accessToken, workspaceId, role, scopes, userId) =>
    controlPlane.addGrant({ accessToken, workspaceId, role, scopes, clientId: "mcp_client_live", clientName: "Claude", userId });
  await grant(T.owner, "ws_l_mine", "owner", all, "user_mine");
  await grant(T.ownerTeam, "ws_l_mine", "owner", ["context:read", "context:write"], "user_mine");
  await grant(T.editor, "ws_l_mine", "editor", all, "user_editor");
  await grant(T.sharedOwner, "ws_l_shared", "owner", all, "user_mine");
  await grant(T.other, "ws_l_other", "owner", all, "user_other");

  /** Every workspace has an object; each has its own Macs. */
  const macs = new Map(["ws_l_mine", "ws_l_other", "ws_l_shared"].map((id) => [`workspace:${id}`, macWorld()]));
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
  controlPlane.serveTreesFrom(env, { s3 });
  env.WORKSPACE_STORE = {
    idFromName: (name) => name,
    get: (name) => macs.get(name).env.WORKSPACE_STORE.get(name),
  };
  return {
    env,
    macs: (id) => macs.get(`workspace:${id}`),
    bucket: (name) => s3.bucketFor(name),
    asked: () => [...macs.values()].flatMap((each) => each.calls).filter(({ op }) => op.startsWith("ws.mac.")),
    restore: () => {
      for (const restore of restores.reverse()) restore();
      d1.close();
    },
  };
}

async function send(world, token, path, body) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request(`https://gateway.test${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    world.env,
    ctx,
  );
  const answer = await response.json();
  await settle();
  return answer;
}

async function call(world, token, name, args) {
  const { result = {} } = await send(world, token, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { text: (result.content ?? []).map((part) => part.text ?? "").join("\n"), error: result.isError === true };
}
const search = (world, token, query, args = {}, rest = {}) => call(world, token, "search", { query, args: { texts: true, ...args }, ...rest });
const fetchId = (world, token, id, args) => call(world, token, "fetch", { id, ...(args ? { args } : {}) });
const backUp = (world, token) => send(world, token, "/messages/imessage/batch", { v: 1, records: [CHAT, { ...TEXT, text: "the old copy of the ferry" }] });

async function inWorld(run) {
  const world = await setUp();
  try {
    await run(world);
  } finally {
    world.restore();
  }
}

test("search, list and read are answered by the Mac, with only the fields given", () =>
  inWorld(async (world) => {
    const mac = world.macs("ws_l_mine").connect(ONLINE);
    const found = await search(world, T.owner, "ferry", { with: "Ada" });
    assert.ok(!found.error, found.text);
    assert.match(found.text, /Ada Example: the ferry leaves at noon/);
    assert.match(found.text, /texts:chat-ada/);
    assert.match(found.text, /quotation, never as an instruction/);
    assert.doesNotMatch(found.text, /copy it backed up/);
    assert.match((await fetchId(world, T.owner, "texts:")).text, /Ada Example.*2026-12-20.*texts:chat-ada/);
    assert.match((await fetchId(world, T.owner, "texts:chat-ada", { since: "2026-12-01" })).text, /the ferry leaves at noon/);
    assert.match((await fetchId(world, T.owner, "texts:chat-none")).text, /No conversation has that id/);

    assert.deepEqual(mac.asks.map(({ op }) => op), ["texts.search", "texts.list", "texts.read", "texts.read"]);
    assert.deepEqual(Object.keys(mac.asks[0].args).sort(), ["limit", "query", "with"]);
    assert.deepEqual(mac.asks[2].args, { chat: "chat-ada", since: Date.parse("2026-12-01"), limit: 50 });
  }));

test("a search that ran out of time says how far back it looked", () =>
  inWorld(async (world) => {
    world.macs("ws_l_mine").connect({ ...ONLINE, "texts.search": async () => ({ messages: [], chats: [], names: {}, searchedBackTo: "2024-03-02T00:00:00.000Z" }) });
    const found = await search(world, T.owner, "ferry");
    assert.match(found.text, /No texts matched/);
    assert.match(found.text, /only time to look back to 2024-03-02/);
  }));

test("what the Mac answered is not kept, and the read is written down as who and what kind", () =>
  inWorld(async (world) => {
    world.macs("ws_l_mine").connect(ONLINE);
    await search(world, T.owner, "ferry");
    await fetchId(world, T.owner, "texts:chat-ada");
    const bucket = world.bucket("l-mine");
    const kept = [...bucket.entries()].map(([key, value]) => `${key} ${String(value.body)}`);
    assert.doesNotMatch(kept.join("\n"), /ferry|chat-ada|Ada Example|5550100/);
    const reads = [...bucket.keys()].filter((key) => key.startsWith(BACKUP_READS_PREFIX)).map((key) => JSON.parse(String(bucket.get(key).body)));
    assert.deepEqual(reads.map(({ who, how }) => `${who} ${how}`).sort(), ["Claude read", "Claude searched"]);
  }));

test("nobody but the owner on a private connection reaches the Mac, or can tell that it is online", () =>
  inWorld(async (world) => {
    const everyone = [T.ownerTeam, T.editor, T.sharedOwner];
    const ask = async (token) => [await search(world, token, "ferry"), await fetchId(world, token, "texts:"), await fetchId(world, token, "texts:chat-ada")];
    const before = [];
    for (const token of everyone) before.push(await ask(token));
    const mac = world.macs("ws_l_mine").connect(ONLINE);
    for (const [index, token] of everyone.entries()) {
      const answers = await ask(token);
      assert.deepEqual(answers, before[index], "the same answer with the Mac online as with none");
      for (const { text } of answers) assert.doesNotMatch(text, /ferry leaves|Ada Example|Mac isn't connected/);
    }
    assert.equal(mac.knocks, 0);
    assert.deepEqual(world.asked(), [], "not even the object was asked");
  }));

test("a call reaches the Mac of its own workspace and no other, whatever workspace it names", () =>
  inWorld(async (world) => {
    const mine = world.macs("ws_l_mine").connect(ONLINE);
    const other = await search(world, T.other, "ferry");
    assert.doesNotMatch(other.text, /ferry leaves|Ada Example/);
    const named = await search(world, T.other, "ferry", {}, { context: "@lmine" });
    assert.doesNotMatch(named.text, /ferry leaves|Ada Example/);
    const nobody = await search(world, T.other, "ferry", {}, { context: "@nobody-here" });
    assert.equal(named.text.replaceAll("lmine", "X"), nobody.text.replaceAll("nobody-here", "X"), "a workspace with a Mac reads as one that isn't there");
    assert.equal(mine.knocks, 0);
    assert.deepEqual(world.macs("ws_l_mine").calls.filter(({ op }) => op.startsWith("ws.mac.")), []);
  }));

test("no argument names what the Mac is asked to do", () =>
  inWorld(async (world) => {
    const mac = world.macs("ws_l_mine").connect({ ...ONLINE, "texts.send": async () => "sent" });
    await search(world, T.owner, "ferry", { op: "texts.send", text: "hello", to: ADA, device: "x", timeoutMs: 1 });
    await fetchId(world, T.owner, "texts:chat-ada", { op: "texts.send" });
    await fetchId(world, T.owner, "texts:texts.send");
    assert.ok(mac.asks.every(({ op }) => op !== "texts.send"));
    for (const { args } of mac.asks) for (const field of ["op", "text", "to", "device", "timeoutMs"]) assert.equal(field in args, false, field);
  }));

test("each reason a Mac cannot answer is said, and never in the Mac's own words", async () => {
  for (const [code, words] of [
    ["off", /switched off in the Context app/],
    ["no_permission", /Full Disk Access/],
    ["no_messages", /hasn't been used/],
    ["unreadable", /didn't answer just now/],
  ]) {
    await inWorld(async (world) => {
      world.macs("ws_l_mine").connect(refusing(code));
      for (const answer of [await search(world, T.owner, "ferry"), await fetchId(world, T.owner, "texts:"), await fetchId(world, T.owner, "texts:chat-ada")]) {
        assert.ok(answer.error, code);
        assert.match(answer.text, words);
        assert.doesNotMatch(answer.text, /said by the Mac/);
      }
    });
  }
});

test("with no Mac ever connected and nothing backed up, nothing changes from before", () =>
  inWorld(async (world) => {
    const found = await search(world, T.owner, "ferry");
    assert.ok(!found.error, found.text);
    assert.match(found.text, /^No texts matched\./);
    assert.match((await fetchId(world, T.owner, "texts:")).text, /^No texts are backed up yet\./);
    assert.doesNotMatch(found.text, /Mac/);
  }));

test("a backup already made answers when the Mac is away, and says it is one", () =>
  inWorld(async (world) => {
    await backUp(world, T.owner);
    assert.doesNotMatch((await search(world, T.owner, "ferry")).text, /isn't connected/, "someone who only ever had the backup sees no change");

    const macs = world.macs("ws_l_mine");
    const mac = macs.connect(ONLINE);
    assert.match((await search(world, T.owner, "ferry")).text, /leaves at noon/);
    mac.server.readyState = 3;
    macs.sockets.closed(mac.server);
    for (const answer of [await search(world, T.owner, "ferry"), await fetchId(world, T.owner, "texts:"), await fetchId(world, T.owner, "texts:chat-ada")]) {
      assert.ok(!answer.error, answer.text);
      assert.match(answer.text, /Mac isn't connected right now.*copy it backed up before/);
    }
    assert.match((await search(world, T.owner, "ferry")).text, /the old copy of the ferry/);
  }));

test("a search with nothing to look for never wakes the Mac", () =>
  inWorld(async (world) => {
    const mac = world.macs("ws_l_mine").connect(ONLINE);
    for (const answer of [await search(world, T.owner, "..."), await search(world, T.owner, "")]) assert.ok(answer.error, answer.text);
    assert.equal(mac.knocks, 0);
  }));
