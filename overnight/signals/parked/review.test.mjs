// Extra review cases. The overnight plan owns no new test path in the gateway suite.
import assert from "node:assert/strict";
import { test } from "node:test";
import { objectApps } from "../../../apps/mcp/src/apps/objectApps.js";
import { durableSqlite } from "../../../apps/mcp/test/durableSqlite.mjs";
import { appsOff } from "../../../apps/mcp/src/workspaceStore/appsOff.js";

const type = "grove.picked";
const emits = [{ id: type, about: "note", data: {}, was: ["grove.gathered"] }];
function fixture(heard, other) {
  const { sql, transact } = durableSqlite();
  let send;
  const logs = [];
  const sender = { id: "grove", emits, start(host) {
    send = key => host.events.emit(type, { about: "n1", data: {}, key });
  } };
  const listener = { id: "basket", listens: [{ id: "grove.gathered" }], start: () => ({ heard }) };
  function open(apps) {
    const object = objectApps(apps, entry => logs.push(entry));
    object.start({ sql, rows: { byNoteId: () => ({ path: "a.md" }) } }, { together: transact, arm() {} });
    return () => object.run((_kind, _name, work) => work());
  }
  const run = open([sender, listener, ...(other ? [{ ...listener, id: "cart", start: () => ({ heard: other }) }] : [])]);
  return { sql, send, logs, run, withoutSender: () => open([listener])() };
}

test("deduplication keeps no words and distinguishes different JS keys", async () => {
  const got = [];
  const { sql, send, run, logs } = fixture(event => got.push(event));
  assert.equal(send("draft title"), true);
  assert.equal(send("draft title"), false);
  assert.doesNotMatch(JSON.stringify(sql.exec("SELECT key FROM ws_app_signals").toArray()), /draft title/);
  assert.equal(send("\ud800"), true);
  assert.equal(send("\ud801"), true);
  await run();
  assert.equal(got.length, 3);
  assert.doesNotMatch(JSON.stringify({ got, logs }), /draft title/);
});

test("turning off and on within a single tick discards only earlier work", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const got = [];
  const { sql, send, run } = fixture(event => got.push(event));
  const switches = appsOff(sql);
  const cycle = () => {
    switches.told(["basket"], ["grove"]);
    switches.told([], ["grove", "basket"]);
  };
  send("first");
  cycle();
  send("second");
  cycle();
  send("third");
  await run();
  assert.equal(got.length, 1);
});

test("a stuck listener leaves time for the next listener and later saves", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const got = [];
  const { send, run, logs } = fixture(() => new Promise(() => {}), event => got.push(event));
  send("first");
  const alarm = run();
  t.mock.timers.tick(1000);
  await alarm;
  assert.equal(got.length, 1);
  assert.equal(send("second"), true);
  assert.deepEqual(logs, [{ event: "app_signal_failed", app: "basket", reason: "TimeoutError" }]);
});

test("a queued listener still hears the old name if the sender is absent on restart", async () => {
  const got = [];
  const { send, withoutSender } = fixture(event => got.push(event.type));
  send("first");
  await withoutSender();
  assert.deepEqual(got, ["grove.gathered"]);
});

test("a later listener in the current batch can be switched off and on", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const got = [];
  const { sql, send, run } = fixture(() => {
    const switches = appsOff(sql);
    switches.told(["cart"], ["basket", "grove"]);
    switches.told([], ["grove", "basket", "cart"]);
  }, event => got.push(event));
  send("first");
  await run();
  assert.equal(got.length, 0);
});

test("another save can emit while a listener waits for I/O", async () => {
  let resume;
  const waiting = new Promise(resolve => { resume = resolve; });
  const { send, run } = fixture(() => waiting);
  send("first");
  const alarm = run();
  try {
    assert.equal(send("second"), true);
  } finally {
    resume();
    await alarm;
  }
});

test("a listener that finishes after timeout still cannot send from its callback", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { sql, transact } = durableSqlite();
  let send, late, resume, done;
  const delay = new Promise(resolve => { resume = resolve; });
  const apps = objectApps([
    { id: "grove", emits, start(host) { send = host.events.emit; } },
    { id: "basket", listens: [{ id: type }], emits: [{ id: "basket.full", about: "note", data: {} }],
      start(host) {
        late = () => host.events.emit("basket.full", { about: "n1", data: {}, key: "late" });
        return { heard() {
          done = delay.then(() => assert.throws(late, TypeError));
          return done;
        } };
      } },
  ], () => {});
  apps.start({ sql, rows: { byNoteId: () => ({ path: "a.md" }) } }, { together: transact, arm() {} });
  send(type, { about: "n1", data: {}, key: "first" });
  const alarm = apps.run((_kind, _name, work) => work());
  t.mock.timers.tick(1000);
  await alarm;
  resume();
  await done;
  assert.equal(late(), true);
});
