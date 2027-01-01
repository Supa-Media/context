// When a signal is delivered: retries, startup, a slow listener and one real save. Fake apps, notes and clocks only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { objectApps } from "../src/apps/objectApps.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { objectOf } from "./texBotsWorld.mjs";

const RETRY = 5 * 60_000, KEEP = 30 * 24 * 60 * 60_000;
const type = "grove.picked";
const sender = start => ({ id: "grove", emits: [{ id: type, about: "note", data: {} }], start });
const listener = (id, heard) => ({ id, listens: [{ id: type }], start: () => ({ heard }) });
const emit = (host, about, key) => host.events.emit(type, { about, data: {}, key });

function fixture(t, ...listeners) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const { sql, transact } = durableSqlite();
  let grove;
  const apps = objectApps([sender(host => { grove = host; }), ...listeners], () => {});
  apps.start({ sql, rows: { byNoteId: () => ({ path: "a.md" }) } }, { together: transact, arm() {} });
  assert.equal(emit(grove, "n1", "first"), true);
  return {
    sql,
    switches: appsOff(sql),
    wake: () => apps.kinds({}).signals.wake(),
    alarm: () => apps.run((_kind, _failed, work) => work()),
  };
}

test("turning off and on in the sending millisecond cancels a retry already scheduled for later", async t => {
  const tried = [];
  const { switches, alarm } = fixture(t, listener("basket", event => {
    tried.push(event.id);
    throw new Error();
  }));
  await alarm();
  assert.equal(tried.length, 1);
  switches.told(["basket"], ["grove"]);
  switches.told([], ["grove", "basket"]);
  t.mock.timers.tick(RETRY);
  await alarm();
  assert.equal(tried.length, 1);
});

test("a real object starts its sender once when start emits about an existing note", async () => {
  const { object, put, settle } = await objectOf("ws_fake", { apps: [] });
  const note = await put(20, "areas/one.md", "One.\n");
  await settle();
  const waking = new WorkspaceStore(object.state, object.env);
  const got = [], armedAfterReady = [];
  const arm = waking.armFor.bind(waking);
  waking.armFor = kind => {
    if (kind === "signals") armedAfterReady.push(waking.store !== null);
    return arm(kind);
  };
  let starts = 0, accepted;
  waking.objectApps = [
    sender(host => {
      starts += 1;
      // Bound a broken startup even if arming the alarm re-enters ready().
      if (starts === 1) accepted = emit(host, note, "on-start");
    }),
    listener("basket", event => got.push(event.about)),
  ];
  waking.ready();
  await settle();
  assert.equal(starts, 1);
  assert.deepEqual(armedAfterReady, [true]);
  assert.equal(accepted, true);
  assert.deepEqual(got, []);
  await waking.runAlarm();
  await waking.runAlarm();
  assert.deepEqual(got, [note]);
  assert.equal(starts, 1);
});

for (const outcome of ["success", "failure"]) {
  test(`the alarm moves on at 300 ms and a listener's ${outcome} at 350 ms affects only its own retry`, async t => {
    const slow = [], other = [];
    let settled = false;
    const { alarm } = fixture(t, listener("basket", event => {
      slow.push(event.id);
      if (slow.length === 1) return new Promise((resolve, reject) => setTimeout(() => {
        settled = true;
        if (outcome === "success") resolve();
        else reject(new Error());
      }, 350));
    }), listener("cart", event => {
      other.push(event.id);
      if (other.length === 1) throw new Error();
    }));
    const first = alarm();
    t.mock.timers.tick(300);
    await first;
    assert.equal(settled, false);
    assert.equal(slow.length, 1);
    assert.deepEqual(other, slow);
    t.mock.timers.tick(50);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, true);
    t.mock.timers.tick(RETRY);
    await alarm();
    const [id] = slow;
    assert.deepEqual(other, [id, id]);
    assert.deepEqual(slow, outcome === "success" ? [id] : [id, id]);
  });
}

test("a single changed save in a real object delivers its own signal once, from the alarm", async () => {
  let target;
  const accepted = [], got = [];
  const { store, object, put, settle } = await objectOf("ws_fake", { apps: [
    sender(host => ({
      saved({ noteId }) {
        if (noteId === target) accepted.push(emit(host, noteId, "target-save"));
      },
    })),
    listener("basket", event => got.push(event.about)),
  ] });
  const note = await put(20, "areas/one.md", "One.\n");
  await settle();
  assert.deepEqual(store.sql.exec("SELECT id FROM ws_app_signals").toArray(), []);
  target = note;
  await store.objects.put(`notes/${note}.md`, "Two.\n");
  await settle();
  assert.deepEqual(accepted, [true]);
  assert.deepEqual(got, []);
  await object.runAlarm();
  await settle();
  await object.runAlarm();
  assert.deepEqual(got, [note]);
});

test("what was sent before an app was switched off is not delivered once it is on again", async t => {
  const heard = [];
  const { switches, alarm } = fixture(t, listener("basket", event => heard.push(event.id)));
  t.mock.timers.tick(60_000);
  switches.told(["basket"], ["grove"]);
  t.mock.timers.tick(60_000);
  switches.told([], ["grove", "basket"]);
  await alarm();
  assert.deepEqual(heard, []);
});

test("a signal is forgotten after 30 days, from an alarm it asked for", async t => {
  const { sql, alarm, wake } = fixture(t, listener("basket", () => {}));
  await alarm();
  assert.equal(wake(), 1000 + KEEP);
  t.mock.timers.tick(KEEP);
  await alarm();
  assert.deepEqual(sql.exec("SELECT id FROM ws_app_signals").toArray(), []);
  assert.equal(wake(), null);
});
