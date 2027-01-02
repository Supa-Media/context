// The "something new" dot on another workspace's mark (src/workspaceStore/activityNews.js, personTopics.js): each
// workspace's object says when its own `activity.md` last had a line for the one asking, the person's object asks every
// workspace they are in and keeps only when they last caught up. Fake ids; node:sqlite stands in for a Durable Object's.
import { test } from "node:test";
import assert from "node:assert/strict";

import { renderFile } from "../../../packages/shared/src/activity.cjs";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { personAccessTopics } from "../src/workspaceStore/personTopics.js";
import { recordActivity } from "../src/activity/record.js";
import { activityLatest, newsOf } from "../src/workspaceStore/activityNews.js";
import { reachClient } from "../src/workspaceStore/reachClient.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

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
        const store = { objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), reach: () => ({ call: async () => ({}) }), log: () => {} };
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

test("an owner hears of every line, a member only of the team ones, and nobody else of any", { skip }, async () => {
  const store = await workspace(namespace(), "ws_a");
  assert.deepEqual(activityLatest(store, { userId: "user_o" }), { served: true, at: Date.parse(PRIVATE_AT) });
  assert.deepEqual(activityLatest(store, { userId: "user_m" }), { served: true, at: Date.parse(TEAM_AT) });
  for (const userId of ["user_x", "", undefined, null, 7]) assert.deepEqual(activityLatest(store, { userId }), { served: true, at: null });
  store.members.remove("members", ["user_m"], 5);
  assert.deepEqual(activityLatest(store, { userId: "user_m" }), { served: true, at: null }, "a member who left hears of nothing");
});

test("a workspace with no feed, or with only private lines for a member, has no news", { skip }, async () => {
  const ns = namespace();
  assert.deepEqual(activityLatest(await workspace(ns, "ws_a", { entries: null }), { userId: "user_o" }), { served: true, at: null });
  const hidden = await workspace(ns, "ws_b", { entries: [line(PRIVATE_AT, "private", "x.md")] });
  assert.deepEqual(activityLatest(hidden, { userId: "user_m" }), { served: true, at: null });
});

test("nothing is answered until both the notes and the members are read from the object", { skip }, async () => {
  const ns = namespace();
  assert.deepEqual(activityLatest(await workspace(ns, "ws_a", { home: "bucket" }), { userId: "user_o" }), { served: false });
  assert.deepEqual(activityLatest(await workspace(ns, "ws_b", { members: "convex" }), { userId: "user_o" }), { served: false });
});

test("a person's object asks each workspace over the wire, and one that fails or hangs leaves only itself out", { skip }, async () => {
  const ns = namespace();
  await workspace(ns, "ws_a");
  const real = reachClient({ WORKSPACE_STORE: ns });
  const reach = (id) => (id === "ws_down" ? { call: async () => { throw new Error("down"); } } : id === "ws_slow" ? { call: () => new Promise(() => {}) } : id === "ws_none" ? null : real(id));
  assert.deepEqual(await newsOf(reach, ["ws_down", "ws_a", "ws_slow", "ws_none"], "user_m", 400), [{ workspaceId: "ws_a", at: Date.parse(TEAM_AT) }]);
});

const reader = (userId, over = {}) => ({ side: "person", userId, workspaceId: "ws_pm", role: "owner", scope: "private", groups: [], grantId: "g1", deadline: 9e15, ...over });

function personWorld(clock) {
  const person = personRows(durableSql());
  person.pin("user_m");
  person.put("reach", [
    { workspaceId: "ws_pm", slug: "mo", kind: "personal", role: "owner", groups: [], at: 1 },
    { workspaceId: "ws_a", slug: "acme", kind: "shared", role: "editor", groups: [], at: 2 },
    { workspaceId: "ws_pin", slug: "context-lc", kind: "shared", role: "member", groups: ["#pin"], pinned: true, at: 3 },
  ]);
  person.setHome("object");
  const asked = [];
  const reach = (id) => ({ call: async (op, body) => (asked.push([id, op, body]), { served: true, at: 5 }) });
  return { person, asked, ...personAccessTopics({ person }, { now: () => clock.now, reach }) };
}

test("the person's object asks only the workspaces they are in, as themselves", { skip }, async () => {
  const world = personWorld({ now: 100 });
  assert.deepEqual(await world.topics.activity_news.rows(reader("user_m")), [{ workspaceId: "ws_a", at: 5 }, { workspaceId: "ws_pm", at: 5 }]);
  assert.deepEqual(world.asked.map(([id, op, body]) => [id, op, body]), [["ws_a", "ws.activity.latest", { workspaceId: "ws_a", userId: "user_m" }], ["ws_pm", "ws.activity.latest", { workspaceId: "ws_pm", userId: "user_m" }]]);
  await assert.rejects(async () => await world.topics.activity_news.rows(reader("user_o")), { code: "forbidden" });
  assert.throws(() => world.topics.activity_seen.rows(reader("user_o")), { code: "forbidden" });
  assert.throws(() => world.topics.activity_seen.rows(reader("user_m", { side: "workspace" })), { code: "forbidden" });
});

test("catching up moves forward only, on the object's clock, and only for a workspace they are in", { skip }, async () => {
  const clock = { now: 100 };
  const world = personWorld(clock);
  const seen = () => world.topics.activity_seen.rows(reader("user_m"));
  assert.deepEqual(seen(), { since: 100, seen: {} }, "nothing from before the first look is ever new");
  clock.now = 200;
  await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a", at: 9e15 });
  assert.deepEqual(seen(), { since: 100, seen: { ws_a: 200 } });
  clock.now = 150;
  await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a" });
  assert.deepEqual(seen(), { since: 100, seen: { ws_a: 200 } });
  for (const workspaceId of ["ws_pin", "ws_other", undefined, "__proto__"]) {
    await assert.rejects(world.ops.mark_activity_seen(reader("user_m"), { workspaceId }), { code: "forbidden" });
  }
  await assert.rejects(world.ops.mark_activity_seen(reader("user_o"), { workspaceId: "ws_a" }), { code: "forbidden" });
  clock.now = 260;
  await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a", agoMs: 20 });
  assert.deepEqual(seen().seen, { ws_a: 240 }, "a press sent late counts from when it was pressed");
  await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_pm", agoMs: 9_999 });
  assert.equal(seen().seen.ws_pm, 100, "and never from before the first look");
  for (const agoMs of [-1, 1.5, "5", null]) await assert.rejects(world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_a", agoMs }), { code: "bad_time" });
  world.person.remove("reach", ["workspace:ws_a"], 9);
  clock.now = 300;
  await world.ops.mark_activity_seen(reader("user_m"), { workspaceId: "ws_pm" });
  assert.deepEqual(seen(), { since: 100, seen: { ws_pm: 300 } }, "a workspace they left is forgotten");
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
