// The "something new" dot on another workspace's mark (src/workspaceStore/activityNews.js, personTopics.js): each
// workspace's object says when its own `activity.md` last had a line for the one asking, the person's object asks every
// workspace they are in and keeps neither answer; each workspace keeps when its members caught up. Fake ids; node:sqlite stands in for a Durable Object's.
import { test } from "node:test";
import assert from "node:assert/strict";

import { renderFile } from "../../../packages/shared/src/activity.cjs";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { personAccessTopics } from "../src/workspaceStore/personTopics.js";
import { recordActivity } from "../src/activity/record.js";
import { activityLatest, activityMarks, activitySeen, newsOf } from "../src/workspaceStore/activityNews.js";
import { reachClient } from "../src/workspaceStore/reachClient.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";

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

function namespace() {
  const objects = new Map();
  return {
    stores: objects,
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = { objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), activityMarks: activityMarks(sql), reach: () => ({ call: async () => ({}) }), log: () => {} };
        objects.set(id.name, { store, fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const TEAM_AT = "2027-01-01T08:00:00.000Z";
const PRIVATE_AT = "2027-01-01T09:00:00.000Z";
const line = (at, vis, path) => ({ at, kind: "added", paths: [path], n: 1, vis, by: "@ann", via: null, note: null });
const NOTE = "0199a000-0000-7000-8000-000000000001";

/** A workspace with an owner, a member and a feed whose newest line is private. */
async function workspace(ns, id, { entries = [line(PRIVATE_AT, "private", "2-areas/pay.md"), line(TEAM_AT, "team", "1-projects/a.md")], home = "object", members = "object" } = {}) {
  const ws = workspaceClient({ WORKSPACE_STORE: ns }, id);
  if (entries !== null) {
    await ws.rows.put([{ id: "n1", noteId: NOTE, path: "activity.md", kind: "file", at: 10 }]);
    await ws.bodies.put(`notes/${NOTE}.md`, renderFile(entries, ""));
  }
  await ws.members.put(
    [
      { userId: "user_o", personalWorkspaceId: "ws_po", role: "owner", groups: [], at: 1 },
      { userId: "user_m", personalWorkspaceId: "ws_pm", role: "editor", groups: [], at: 1 },
    ],
    { workspace: { slug: "acme", kind: "shared" } },
  );
  const { store } = ns.get(ns.idFromName(`workspace:${id}`));
  store.rows.setHome(home);
  store.members.setHome(members);
  return store;
}

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const latest = (store, userId, now = NOW) => activityLatest(store, { userId }, now);

test("an owner hears of every line, a member only of the team ones, and nobody else of any", { skip }, async () => {
  const store = await workspace(namespace(), "ws_a");
  assert.deepEqual(latest(store, "user_o"), { served: true, at: Date.parse(PRIVATE_AT), seenAt: NOW });
  assert.deepEqual(latest(store, "user_m"), { served: true, at: Date.parse(TEAM_AT), seenAt: NOW });
  for (const userId of ["user_x", "", undefined, null, 7]) assert.deepEqual(latest(store, userId), { served: true, at: null, seenAt: null });
  store.members.remove("members", ["user_m"], 5);
  assert.deepEqual(latest(store, "user_m"), { served: true, at: null, seenAt: null }, "a member who left hears of nothing");
});

test("a workspace with no feed, or with only private lines for a member, has no news", { skip }, async () => {
  const ns = namespace();
  assert.equal(latest(await workspace(ns, "ws_a", { entries: null }), "user_o").at, null);
  const hidden = await workspace(ns, "ws_b", { entries: [line(PRIVATE_AT, "private", "x.md")] });
  assert.equal(latest(hidden, "user_m").at, null);
});

test("nothing is answered or kept until both the notes and the members are read from the object", { skip }, async () => {
  const ns = namespace();
  for (const store of [await workspace(ns, "ws_a", { home: "bucket" }), await workspace(ns, "ws_b", { members: "convex" })]) {
    assert.deepEqual(latest(store, "user_o"), { served: false });
    assert.deepEqual(activitySeen(store, { userId: "user_o" }, NOW), { served: false });
    assert.equal(store.activityMarks.get("user_o"), null);
  }
});

test("the workspace keeps when each member caught up: from their first ask, forward only, on its own clock", { skip }, async () => {
  const store = await workspace(namespace(), "ws_a");
  const seen = (userId, now, agoMs) => activitySeen(store, { userId, agoMs, at: 9e15 }, now);
  assert.equal(latest(store, "user_m", 100).seenAt, 100, "nothing from before the first look is ever new");
  assert.equal(latest(store, "user_m", 120).seenAt, 100, "asking again is not catching up");
  assert.deepEqual(seen("user_m", 200), { served: true, seenAt: 200 });
  assert.equal(seen("user_m", 150).seenAt, 200, "a slow clock moves nothing back");
  assert.equal(seen("user_m", 260, 20).seenAt, 240, "a press sent late counts from when it was pressed");
  assert.equal(latest(store, "user_o", 300).seenAt, 300, "and each member has a mark of their own");
  assert.equal(seen("user_o", 310, 9_999).seenAt, 300, "never from before the first look");
  for (const agoMs of [-1, 1.5, "5", null]) assert.equal(seen("user_m", 400, agoMs).error, "bad_time");
  for (const userId of ["user_x", undefined, 7]) assert.equal(seen(userId, 400).error, "forbidden");
  store.members.remove("members", ["user_m"], 5);
  assert.equal(seen("user_m", 400).error, "forbidden");
  assert.equal(store.activityMarks.get("user_m"), 240);
  assert.equal(store.activityMarks.get("user_x"), null);
});

test("a first press with no ask before it starts the mark now, whatever its age", { skip }, async () => {
  const store = await workspace(namespace(), "ws_a");
  assert.equal(activitySeen(store, { userId: "user_m", agoMs: 9_999 }, 10_000).seenAt, 10_000);
});

const reader = (userId, over = {}) => ({ side: "person", userId, workspaceId: "ws_pm", role: "owner", scope: "private", groups: [], grantId: "g1", deadline: 9e15, ...over });

/** `reach` stands for the other workspaces' objects. */
function personWorld(reach) {
  const person = personRows(durableSql());
  person.pin("user_m");
  person.put("reach", [
    { workspaceId: "ws_pm", slug: "mo", kind: "personal", role: "owner", groups: [], at: 1 },
    { workspaceId: "ws_a", slug: "acme", kind: "shared", role: "editor", groups: [], at: 2 },
    { workspaceId: "ws_pin", slug: "context-lc", kind: "shared", role: "member", groups: ["#pin"], pinned: true, at: 3 },
  ]);
  person.setHome("object");
  return { person, ...personAccessTopics({ person }, { now: () => 100, reach }) };
}

test("a person's object asks each workspace over the wire, and one that fails or hangs leaves only itself out", { skip }, async () => {
  const ns = namespace();
  await workspace(ns, "ws_a");
  const real = reachClient({ WORKSPACE_STORE: ns });
  const reach = (id) => (id === "ws_down" ? { call: async () => { throw new Error("down"); } } : id === "ws_slow" ? { call: () => new Promise(() => {}) } : id === "ws_none" ? null : real(id));
  const [only, ...rest] = await newsOf(reach, ["ws_down", "ws_a", "ws_slow", "ws_none"], "user_m", 400);
  assert.deepEqual([only.workspaceId, only.at, rest], ["ws_a", Date.parse(TEAM_AT), []]);
  // And a press crosses the same way, and is what the workspace says next.
  const world = personWorld(reach);
  const { seenAt } = await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a" });
  assert.ok(seenAt >= only.seenAt);
  assert.equal((await newsOf(reach, ["ws_a"], "user_m"))[0].seenAt, seenAt);
});

test("the person's object asks and tells only the workspaces they are in, as themselves, and keeps nothing", { skip }, async () => {
  const asked = [];
  const world = personWorld((id) => ({ call: async (op, body) => (asked.push([id, op, body]), { served: true, at: 5, seenAt: 4 }) }));
  assert.deepEqual(await world.topics.activity_news.rows(reader("user_m")), [{ workspaceId: "ws_a", at: 5, seenAt: 4 }, { workspaceId: "ws_pm", at: 5, seenAt: 4 }]);
  assert.deepEqual(asked.splice(0), [["ws_a", "ws.activity.latest", { workspaceId: "ws_a", userId: "user_m" }], ["ws_pm", "ws.activity.latest", { workspaceId: "ws_pm", userId: "user_m" }]]);
  assert.deepEqual(await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a", agoMs: 7 }), { seenAt: 4 });
  assert.deepEqual(asked.splice(0), [["ws_a", "ws.activity.seen", { workspaceId: "ws_a", userId: "user_m", agoMs: 7 }]]);
  await assert.rejects(async () => await world.topics.activity_news.rows(reader("user_o")), { code: "forbidden" });
  for (const workspaceId of ["ws_pin", "ws_other", undefined, "__proto__"]) {
    await assert.rejects(world.ops.mark_activity_seen(reader("user_m"), { workspaceId }), { code: "forbidden" });
  }
  await assert.rejects(world.ops.mark_activity_seen(reader("user_o"), { workspaceId: "ws_a" }), { code: "forbidden" });
  assert.deepEqual(asked, []);
});

test("a press the workspace did not hear is said so, and one it refuses is refused", { skip }, async () => {
  const press = (answer) => personWorld(() => ({ call: async () => answer() })).ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a" });
  await assert.rejects(press(() => { throw new Error("down"); }), { code: "not_served" });
  await assert.rejects(press(() => ({ served: false })), { code: "not_served" });
  await assert.rejects(press(() => ({ served: true, error: "forbidden" })), { code: "forbidden" });
});

test("the control plane's door can't read or move a member's mark", { skip }, async () => {
  const ns = namespace();
  await workspace(ns, "ws_a");
  const through = async (op) => {
    const request = new Request("https://gateway.test/internal/workspace-store", { method: "POST", headers: { authorization: "Bearer s", "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ userId: "user_m", home: "object" }) });
    return (await handleWorkspaceStoreDoor(request, { WORKSPACE_STORE: ns, GATEWAY_SECRET: "s" }, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "ws_a", owners: [] }) } })).status;
  };
  assert.equal(await through("ws.home"), 200, "the same call, for an op the control plane may ask");
  for (const op of ["ws.activity.latest", "ws.activity.seen"]) assert.equal(await through(op), 403, op);
});

test("a line dated ahead of the clock is no news until then", { skip }, async () => {
  const ahead = "2099-01-01T00:00:00.000Z";
  const store = await workspace(namespace(), "ws_a", { entries: [line(ahead, "team", "x.md"), line(TEAM_AT, "team", "1-projects/a.md")] });
  assert.equal(activityLatest(store, { userId: "user_m" }).at, Date.parse(TEAM_AT));
  assert.equal(activityLatest(store, { userId: "user_m" }, Date.parse(ahead)).at, Date.parse(ahead));
});

test("a line landing wakes the search, and a change nobody would mention does not", async () => {
  let landed = 0;
  const files = new Map();
  const store = {
    get: async (key) => (files.has(key) ? { etag: "e", text: async () => files.get(key) } : null),
    put: async (key, text) => (files.set(key, text), { etag: "e" }),
    activityLanded: () => (landed += 1),
  };
  await recordActivity(store, { action: "create_folder", paths: ["1-projects/empty"], details: {} });
  assert.equal(landed, 0);
  await recordActivity(store, { action: "create_note", paths: ["1-projects/a.md"], details: {} });
  assert.equal(files.has("activity.md"), true);
  assert.equal(landed, 1);
});
