import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { replaceChart, seedChart } from "./orgSeats.mjs";
import { positionHistory } from "../src/workspaceStore/positionMail.js";

function world() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...args) {
      const statement = db.prepare(q);
      const result = statement.all(...args);
      return { toArray: () => result };
    },
  };
  const ledger = workspaceDecisionLedger(sql);
  let version = 0;
  const position = "new-director-42";
  function appoint(actor, kind = "bot", seat = {}) {
    const data = {
      mailSeats: [
        {
          id: position,
          actor,
          kind,
          path: "organization/positions/new-director-42.md",
          ...seat,
        },
      ],
    };
    const result = version
      ? replaceChart(sql, version, data)
      : seedChart(sql, data);
    assert.equal(result.ok, true);
    version++;
  }
  const bots = {
    cardOfMail: (mail) =>
      ["first", "second", "other"].includes(mail)
        ? { props: { belongs_to: mail === "other" ? "@bob" : "@ada" } }
        : null,
    mailOf: (v) => v,
  };
  const rows = {
    byNoteId: (id) => ({ path: "areas/test/mail/" + id + ".md" }),
  };
  const inbox = () => botInbox(sql, { rows, directory: () => bots });
  const routines = { inbox: inbox(), bots, budget: () => null };
  const told = [];
  let text = "# Test\n";
  const watch = botMailWatch(sql, {
    rows,
    objects: { get: () => ({ body: new TextEncoder().encode(text) }) },
    facts: { props: () => ({ props: [] }) },
    tell: (m) => {
      told.push(m.bot);
    },
    defer: () => {},
    routines,
  });
  let now = Date.now() - 2000;
  function send(from, to, replyTo, mailKind = "ask") {
    const at = new Date(++now).toISOString();
    const outcome = mail.appendMail(text, {
      from,
      to,
      at,
      replyTo,
      mailKind,
      text: "Check this request",
    });
    assert.equal(outcome.error, undefined);
    for (const change of outcome.changes)
      text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    watch.noted("notes/n.md", { created: false, changed: true });
    watch.drain();
    return at;
  }
  const history = (sees = () => true, v = version) =>
    positionHistory(
      { rows, sql, areaRoutines: routines },
      { position, chartVersion: v },
      sees,
    );
  return {
    position,
    appoint,
    inbox,
    history,
    told,
    send,
    address: "role:" + position,
  };
}
test("the seat retains pending and answered correspondence through a restart and change of holder", () => {
  const { appoint, inbox, history, told, send, address, position } = world();
  appoint("first");
  const root = send("@sender", address);
  assert.deepEqual(told, ["first"]);
  const initial = inbox().check("first");
  assert.equal(initial.length, 1);
  assert.equal(initial[0].position, position);
  assert.equal(history().threads[0].thread, initial[0].thread);
  assert.equal(history(() => false).served, false);
  assert.equal(history((p) => !p.startsWith("areas/")).threads.length, 0);
  appoint(null);
  assert.equal(inbox().check("first").length, 0);
  appoint("second");
  assert.equal(history(() => true, 1).served, false);
  assert.equal(inbox().check("first").length, 0);
  assert.equal(
    inbox().check("second", (p) => !p.startsWith("areas/")).length,
    0,
  );
  assert.equal(inbox().check("second")[0].thread, initial[0].thread);
  assert.equal(inbox().counts()[0].bot, "second");
  send("first", "everyone", root, "note");
  assert.equal(history().threads[0].open, true);
  send("second", "everyone", root, "note");
  assert.equal(inbox().check("second").length, 0);
  appoint("first");
  assert.equal(history().threads[0].open, false);
  assert.equal(inbox().check("first").length, 0);
  send("@sender", address, root);
  assert.equal(history().threads.length, 1);
  assert.equal(inbox().check("first").length, 1);
});
test("private asks stay personal, same principal only, new work waits through a vacancy", () => {
  const { appoint, send, address, history, inbox } = world();
  appoint("first");
  send("@sender", "first");
  send("@sender", address);
  appoint("other");
  assert.equal(history().threads.length, 0);
  assert.equal(inbox().check("other").length, 0);
  appoint(null);
  send("@sender", address);
  appoint("second");
  assert.equal(history().threads.length, 2);
  assert.equal(inbox().check("second").length, 2);
  assert.equal(inbox().check("first").length, 1);
});

test("numbering a seat keeps the mail it had under its slug", () => {
  const { appoint, inbox, history, send, address, position } = world();
  appoint("first");
  const root = send("@sender", address);
  const before = inbox().check("first");
  assert.equal(before.length, 1);
  appoint("first", "bot", { id: "pos-42", aliases: [position] });
  assert.equal(inbox().check("first")[0].thread, before[0].thread);
  assert.equal(history().threads[0].thread, before[0].thread);
  // A follow-up to either address stays one thread, and the holder's reply answers it.
  send("@sender", "role:pos-42", root);
  assert.equal(inbox().check("first").length, 1);
  send("first", "everyone", root, "note");
  assert.equal(inbox().check("first").length, 0);
});
