/**
 * A stuck usage sync tells a person (`src/data/sync/usageAlert.js`): the second failed run in a row mails the holder
 * of its `bug_area` one note, a third sends nothing more, and a good run starts the count again.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `alertWhenStuck` not checking `last.alerted`: "told once" fails on the third run's second note.
 * 2. `alertWhenStuck` alerting on the first failure (no `last` check): "a good run starts the count again" fails, the
 *    one failure after a good run telling.
 * 3. `runOne` dropping `alerted` from the outcome it keeps: "told once" fails, the third run telling again.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataNamespace, dataObject, guestRules, noteId, RULES, skip, world } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { USAGE_SHEETS } from "../src/data/sync/runUsage.js";
import { stuckText } from "../src/data/sync/usageAlert.js";
import { deriveSearchQualityKey } from "../src/search/quality.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

const KEY = await deriveSearchQualityKey("r".repeat(64), "context-usage-person-v1");
const USAGE_RULES = { ...RULES, etag: "m.u", folders: [...RULES.folders, { prefix: "data/usage", visibility: "private" }] };
const MAILBOX = "bots/steve/mail/bug-routing.md";
const HOUR = 3_600_000;

/** Alice's usage source, with `bug_area`, whose export fails while `w.down` is true; the holder the object names is recorded. */
async function stuckWorld() {
  const w = await world();
  w.env.USAGE_WORKSPACE = "alice";
  w.env.CONTEXT_BUG_ROUTING = "on";
  w.down = true;
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, {
    now: () => w.clock.now,
    personKey: KEY,
    usageExport: async () => {
      if (w.down) throw new Error("down");
      return { activity: [], texts: [], signups: [], bugs: [], onboarding: { events: [], rungs: [], cut: false }, testPeople: [] };
    },
    openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)),
  });
  const who = w.alice;
  const names = Object.keys(USAGE_SHEETS);
  const ids = Object.fromEntries(names.map((name, i) => [name, noteId(30 + i)]));
  who.object.store.rows.put([
    { id: "d-usage", path: "data/usage", kind: "folder", at: 1 },
    { id: "f-uabout", path: "data/usage/about.md", kind: "file", at: 2, storageKey: `notes/${noteId(20)}.md`, noteId: noteId(20), etag: "e-ua" },
    ...names.map((name, i) => ({ id: `f-u${name}`, path: `data/usage/${USAGE_SHEETS[name].file}`, kind: "file", at: 3 + i, storageKey: `files/${ids[name]}.csv`, noteId: ids[name], etag: `e-u${name}` })),
  ]);
  await who.object.store.objects.put(`notes/${noteId(20)}.md`, "---\nsource: usage\nname: Context usage\nbug_area: areas/product/feedback\n---\n\nContext-wide activity.\n");
  for (const name of names) await who.bucket.put(`files/${ids[name]}.csv`, "");
  const client = workspaceClient(w.env, who.pwid);
  await client.rules.put(USAGE_RULES, "member");
  await client.rules.put(guestRules(USAGE_RULES), "guest");
  who.object.store.rows.putRules(USAGE_RULES);
  w.asked = [];
  for (const { store } of w.ns.objects.values()) {
    store.bugRoutes = { holder: (fields) => (w.asked.push(fields), { served: true, holder: { holder: "Steve", path: MAILBOX, to: "steve" } }) };
  }
  // The holder's mailbox, made already (as bug routing makes one), read through its editing history as its mail is.
  const box = { path: MAILBOX, key: `notes/${noteId(60)}.md`, noteId: noteId(60) };
  who.object.store.rows.put([{ id: "f-box", path: MAILBOX, kind: "file", at: 20, storageKey: box.key, noteId: box.noteId, etag: "e-box" }]);
  await who.object.store.objects.put(box.key, "# Mail from bug routing\n");
  w.mailbox = async () => {
    const text = (await client.collab.read({ ...box, start: true }))?.collaboration?.text ?? "";
    return text.includes("failed twice") ? text : null;
  };
  w.next = async () => {
    w.clock.now += HOUR;
    await dataObject(w, who.pwid).instance.alarm();
  };
  return w;
}

const notes = (text) => (text ?? "").split(stuckText("").split(":")[0]).length - 1;

test("the first failed run tells nobody; the second mails the bug_area holder once, and a third sends nothing more", { skip }, async () => {
  const w = await stuckWorld();
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed", JSON.stringify(armed.body.last));
  assert.equal(await w.mailbox(), null, "the first failed run tells nobody");

  await w.next();
  assert.deepEqual(w.asked, [{ area: "areas/product/feedback", workspaceId: w.alice.pwid }]);
  const told = await w.mailbox();
  assert.equal(notes(told), 1, told);
  assert.match(told, /failed twice in a row/);
  assert.match(told, /Context couldn't read usage just now/);

  await w.next();
  assert.equal(notes(await w.mailbox()), 1, "told once");
});

test("a good run starts the count again", { skip }, async () => {
  const w = await stuckWorld();
  await arm(w, w.alice, "data/usage/about.md");
  await w.next();
  assert.equal(notes(await w.mailbox()), 1);
  w.down = false;
  await w.next();
  w.down = true;
  await w.next();
  assert.equal(notes(await w.mailbox()), 1, "one failure after a good run tells nobody");
  await w.next();
  assert.equal(notes(await w.mailbox()), 2, "a new streak of two is told");
});

test("with bug routing off, a stuck sync mails nobody", { skip }, async () => {
  const w = await stuckWorld();
  w.env.CONTEXT_BUG_ROUTING = "off";
  await arm(w, w.alice, "data/usage/about.md");
  await w.next();
  assert.equal(await w.mailbox(), null);
  assert.deepEqual(w.asked, []);
});
