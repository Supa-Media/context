/**
 * A push laid under what the object has already done (`src/workspaceStore/pushBehind.js`): rows, rules and the access
 * set end up agreeing with the tree, and laying the object's changes over a push only ever takes access away.
 * Made-up ids.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   the object's changes not laid over → most cases fail, "a note's new setting is kept" and "a person dropped here" among them.
 *   a change laid over whatever its effect → "the control plane's narrower setting…", "a return to inherit…" and "a last
 *   grantee…" fail.
 *   every word laid over, not the last → "only the last word…" fails.
 *   added people laid over too → "the control plane's shorter list…" fails.
 *   a dropped person not laid over → "a person dropped here…" fails.
 *   the rules sent kept whole where the renderings differ → "a new note takes nothing…" and six more fail.
 *   rules kept without their set not caught up, refused or still to come → "rules kept without their set…" fails.
 *   the moves since those rules were read not looked at → the "renamed back" and "back from the trash" cases fail.
 *   moves the control plane has taken not kept → the same cases fail once taken.
 *   the last of a row's earlier names taken alone → "the narrower of the rules…" fails.
 *   a trashed row those rules do not name left out → "…leave a trashed note its owner's" fails.
 *   a clock margin of one second → "…where the control plane's clock is ahead" fails.
 *   no end to asking → "a fresh push is asked for only where one is wanted…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { judgeFor } from "../src/workspaceStore/serve.js";
import { trashListPage } from "../src/workspaceStore/trashList.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { HELD, NEW, NORA, NOTE, object, OPEN } from "./pushedObject.mjs";

for (const landed of [false, true]) {
  const when = landed ? "taken" : "waiting";

  test(`a renamed note keeps its setting (${when})`, async () => {
    const o = await object();
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    if (landed) await o.taken();
    await o.push(300);
    assert.equal(o.seen("areas/offer.md"), "private");
    // And the object goes on deciding: it is not left asking the control plane.
    await o.write("ws.write.access", { path: "areas/offer.md", base: "team", actor: NORA }, 400);
    assert.equal(o.seen("areas/offer.md"), "team");
  });

  test(`a renamed folder keeps its setting (${when})`, async () => {
    const o = await object();
    const inner = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
    o.store.rows.put([{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await o.push(110, { rows: [OPEN, HELD, inner] });
    await o.rename("areas/inner", "areas/closed", 200);
    if (landed) await o.taken();
    await o.push(300, { rows: [OPEN, HELD, inner] });
    assert.equal(o.seen("areas/closed/x.md"), "private");
  });

  test(`a moved note keeps its setting (${when})`, async () => {
    const o = await object();
    o.store.rows.put([{ id: "row-own", path: "own", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "own/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    // Private by its folder alone: the move gives it a rule of its own, which the push has not seen.
    await o.rename("own/x.md", "areas/x.md", Date.now());
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: Date.now() - 50 });
    assert.equal(o.seen("areas/x.md"), "private");
  });

  test(`a note's new setting is kept (${when})`, async () => {
    const o = await object({ ...HELD, base: "team" });
    await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, Date.now());
    const read = Date.now() - 50;
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: read });
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a new note's setting is kept through a rename (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, now);
    await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "private" }, now + 1);
    await o.rename("areas/new.md", "areas/newer.md", now + 2);
    if (landed) await o.taken();
    // Read once the wait had reached the control plane and before the note's row had.
    await o.push(now + 1000, { at: now - 50, pending: [{ path: "areas/new.md", kind: "file", base: "private", at: now }] });
    assert.equal(o.seen("areas/newer.md"), "private");
  });
}

for (const landed of [false, true]) for (const [how, to] of [["renamed", "areas/later"], ["moved", "projects/inner"]]) for (const differs of [false, true]) {
  test(`a folder ${how} with a held note in it (${landed ? "taken" : "waiting"}${differs ? ", renderings differ" : ""})`, async () => {
    const edit = (rules) => (differs ? { ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] } : rules);
    const o = await object();
    const held = { token: NEW, kind: "file", path: "areas/inner/x.md", base: "private", grantees: [] };
    const rows = [OPEN, HELD, { ...OPEN, token: "row-projects", path: "projects" }, held];
    o.store.rows.put([
      { id: "row-projects", path: "projects", kind: "folder", at: 1 },
      { id: "row-inner", path: "areas/inner", kind: "folder", at: 1 },
      { id: "row-x", noteId: NEW, path: held.path, kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
    ]);
    await o.push(110, { rows });
    await o.rename("areas/inner", to, 200);
    assert.equal(o.seen(`${to}/x.md`), "private");
    if (landed) await o.taken();
    await o.push(300, { rows, edit });
    assert.equal(o.seen(`${to}/x.md`), "private");
    assert.equal(o.seen(`${to}/y.md`), "team");
  });
}

test("rules rendered differently here are kept as sent, a renamed note's among them", async () => {
  const o = await object();
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  const edit = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  await o.push(300, { edit });
  assert.equal(o.store.access.parity().audiences.member.equal, false);
  assert.equal(o.seen("areas/offer.md"), "private");
  assert.equal(o.seen("areas/other.md"), "private");
});

test("rules rendered differently here take this object's newer settings", async () => {
  const edit = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  const o = await object({ ...HELD, base: "team" });
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, now + 1);
  await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "private" }, now + 2);
  await o.rename("areas/plan.md", "areas/offer.md", now + 3);
  await o.rename("areas/new.md", "areas/newer.md", now + 4);
  await o.push(now + 1000, { edit });
  for (const path of ["areas/offer.md", "areas/newer.md"]) assert.equal(o.seen(path), "private", path);
});

test("a renamed note takes its next setting, made here or by the control plane", async () => {
  const o = await object({ ...HELD, base: "team" });
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  await o.push(300, { rows: [OPEN, { ...HELD, base: "team" }] });
  assert.equal(o.seen("areas/offer.md"), "team");
  await o.write("ws.write.access", { path: "areas/offer.md", base: "private", actor: NORA }, 400);
  assert.equal(o.seen("areas/offer.md"), "private");
  // The control plane closes it, still holding its old name.
  const other = await object({ ...HELD, base: "team" });
  await other.rename("areas/plan.md", "areas/offer.md", 200);
  await other.push(300, { rows: [OPEN, HELD] });
  assert.equal(other.seen("areas/offer.md"), "private");
});

test("a push read after everything is kept as it came", async () => {
  const o = await object({ ...HELD, base: "team" });
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.taken();
  // The control plane took it, then its owner opened the note again there.
  await o.push(now + 5000, { at: Date.now() + 3000 });
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a grant taken back here stays taken back", async () => {
  const list = [{ kind: "user", id: "u2", role: "view" }, { kind: "user", id: "u3", role: "view" }];
  const o = await object({ ...HELD, grantees: list });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [list[1]], actor: NORA }, Date.now());
  await o.push(Date.now() + 1000);
  assert.deepEqual(o.store.access.set().rows.find((row) => row.token === NOTE).grantees.map((grantee) => grantee.id), ["u3"]);
});

const differs = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
const TEAM_HELD = { ...HELD, base: "team" };
const U2 = { kind: "user", id: "u2", role: "view" };
const listOf = (o, token = NOTE) => o.store.access.set().rows.find((row) => row.token === token)?.grantees.map((grantee) => grantee.id) ?? [];
const asked = (o) => o.store.mirror.pending().filter((item) => item.change.op === "narrowBases" && item.change.record.rows.length === 0).length;

for (const landed of [false, true]) for (const edit of [(rules) => rules, differs]) {
  const when = `${landed ? "taken" : "waiting"}${edit === differs ? ", rendered differently" : ""}`;
  const later = async (o) => {
    if (landed) await o.taken();
    return { at: Date.now() + 400, edit };
  };

  test(`the control plane's narrower setting stands over one made here (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", base: "team", actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.equal(o.seen("areas/plan.md"), "private");
    assert.equal(asked(o), 1, "a fresh push is asked for");
  });

  test(`the control plane's shorter list stands over one made here (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [U2], actor: NORA }, now);
    assert.deepEqual(listOf(o), ["u2"]);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a waiting setting made here never replaces a narrower one (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/new.md", base: "team", actor: NORA }, now);
    await o.push(now + 1000, { ...(await later(o)), pending: [{ path: "areas/new.md", kind: "file", base: "private", at: now }] });
    assert.equal(o.seen("areas/new.md"), "private");
  });

  test(`a return to inherit is judged by its effect (${when})`, async () => {
    const folder = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
    const inner = { token: NEW, kind: "file", path: "areas/inner/x.md", base: "team", grantees: [] };
    const o = await object();
    o.store.rows.put([{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    const rows = [OPEN, HELD, folder, inner];
    await o.push(110, { rows });
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/inner/x.md", base: "inherit", actor: NORA }, now);
    await o.write("ws.write.access", { path: "areas/plan.md", base: "inherit", actor: NORA }, now + 1);
    assert.equal(o.seen("areas/plan.md"), "team");
    await o.push(now + 1000, { ...(await later(o)), rows });
    assert.equal(o.seen("areas/inner/x.md"), "private", "narrower here, so kept");
    assert.equal(o.seen("areas/plan.md"), "private", "wider here, so left out");
  });

  test(`a last grantee taken away here never leaves a row wider than it was sent (${when})`, async () => {
    const shared = { ...HELD, base: null, grantees: [U2] };
    const o = await object(shared);
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a person dropped here stays dropped (${when})`, async () => {
    const o = await object({ ...HELD, grantees: [U2] });
    const now = Date.now();
    await o.write("ws.write.dropGrantee", { kind: "user", id: "u2", actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
  });

  test(`a new note takes nothing from the note whose name it has (${when})`, async () => {
    const o = await object();
    const rows = [OPEN, HELD, { token: "row-priv", kind: "folder", path: "areas/priv", base: "private", grantees: [] }, { token: NEW, kind: "file", path: "areas/priv/b.md", base: "team", grantees: [] }];
    o.store.rows.put([{ id: "row-priv", path: "areas/priv", kind: "folder", at: 1 }, { id: "row-b", noteId: NEW, path: "areas/priv/b.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await o.push(110, { rows });
    await o.rename("areas/priv/b.md", "areas/priv/c.md", 200);
    assert.equal(o.seen("areas/priv/b.md"), "private");
    await o.push(Date.now() + 1000, { ...(await later(o)), rows });
    assert.equal(o.seen("areas/priv/b.md"), "private");
  });

  test(`several notes moved in one call, and one archived, keep their settings (${when})`, async () => {
    const o = await object();
    const two = { token: NEW, kind: "file", path: "areas/two.md", base: "private", grantees: [] };
    const rows = [OPEN, HELD, two, { ...OPEN, token: "row-archive", path: "archive" }];
    o.store.rows.put([{ id: "row-two", noteId: NEW, path: "areas/two.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }, { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 }]);
    await o.push(110, { rows });
    const who = { scope: "private", groups: [], userId: "u1" };
    await o.write("ws.write.moveMany", { moves: [{ from: "areas/plan.md", to: "areas/plan-b.md" }, { from: "areas/two.md", to: "areas/two-b.md" }], ...who }, 200);
    const filed = await o.write("ws.write.move", { from: "areas/two-b.md", archive: { root: "archive", roots: ["archive"] }, ...who }, 201);
    await o.push(Date.now() + 1000, { ...(await later(o)), rows });
    for (const path of ["areas/plan-b.md", filed.to]) assert.equal(o.seen(path), "private", path);
  });
}

test("rules kept without their set, refused or still to come, keep a renamed note's setting", async () => {
  const twice = (access) => ({ ...access, rows: [...access.rows, access.rows[0]] });
  for (const sent of [{ set: twice }, { alone: true }]) {
    const o = await object();
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    await o.push(300, sent);
    assert.equal(o.seen("areas/offer.md"), "private");
    assert.equal(asked(o), 0);
    // The set, when it comes; and rules that have the rename are kept as sent.
    await o.push(300);
    assert.equal(o.seen("areas/offer.md"), "private");
    await o.push(400, { ...sent, rows: [OPEN, { ...TEAM_HELD, path: "areas/offer.md" }] });
    assert.equal(o.seen("areas/offer.md"), "team");
  }
});

const INNER = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
const INSIDE = { token: NEW, kind: "file", path: "areas/inner/x.md", base: "private", grantees: [] };
const refusedSet = { set: (access) => ({ ...access, rows: [...access.rows, access.rows[0]] }) };

for (const landed of [false, true]) for (const [how, sent] of [["still to come", { alone: true }], ["refused", refusedSet]]) {
  for (const [what, there, path, back] of [
    ["a note renamed", "areas/offer.md", "areas/plan.md", async (o) => await o.rename("areas/offer.md", "areas/plan.md", 300)],
    ["a note renamed twice", "areas/offer.md", "areas/plan.md", async (o) => {
      await o.rename("areas/offer.md", "areas/bid.md", 250);
      await o.rename("areas/bid.md", "areas/plan.md", 300);
    }],
  ]) {
    test(`${what} and renamed back stays held by rules read in between (their set ${how}, ${landed ? "taken" : "waiting"})`, async () => {
      const o = await object();
      await o.rename("areas/plan.md", there, 200);
      await back(o);
      if (landed) await o.taken();
      await o.push(400, { ...sent, rows: [OPEN, { ...HELD, path: there }], at: 1 });
      for (const audience of ["member", "guest"]) assert.equal(o.seen(path, audience), "private", audience);
      assert.equal(o.seen("areas/other.md"), "team", "the rest is as sent");
      await o.push(500);
      assert.equal(o.seen(path), "private");
    });
  }
  for (const base of ["private", "team"]) {
    test(`a held note in a ${base} folder renamed and renamed back stays held by rules read in between (their set ${how}, ${landed ? "taken" : "waiting"})`, async () => {
      const o = await object();
      o.store.rows.put([
        { id: "row-inner", path: "areas/inner", kind: "folder", at: 1 },
        { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
      ]);
      await o.push(110, { rows: [OPEN, HELD, { ...INNER, base }, INSIDE] });
      await o.rename("areas/inner", "areas/later", 200);
      await o.rename("areas/later", "areas/inner", 300);
      if (landed) await o.taken();
      await o.push(400, { ...sent, rows: [OPEN, HELD, { ...INNER, base, path: "areas/later" }, { ...INSIDE, path: "areas/later/x.md" }], at: 1 });
      assert.equal(o.seen("areas/inner/x.md"), "private");
      assert.equal(o.seen("areas/inner/new.md"), base);
    });
  }

  test(`a note back from the trash stays held by rules read before that (their set ${how}, ${landed ? "taken" : "waiting"})`, async () => {
    const o = await object();
    const { to } = await o.write("ws.write.trash", { path: "areas/plan.md", scope: "private", groups: [], userId: "u1" }, 200);
    await o.write("ws.write.restore", { from: to, to: "areas/plan.md", scope: "private", groups: [], userId: "u1" }, 300);
    if (landed) await o.taken();
    for (const rows of [[OPEN, { ...HELD, path: to }], [OPEN]]) {
      await o.push(400, { ...sent, rows, at: 1 });
      assert.equal(o.seen("areas/plan.md"), "private");
    }
  });
}

test("rules that do not name it, kept without their set, leave a trashed note its owner's", async () => {
  const o = await object();
  const { to } = await o.write("ws.write.trash", { path: "areas/plan.md", scope: "private", groups: [], userId: "u1" }, 200);
  await o.taken();
  const listed = (who) => trashListPage(o.store.sql, judgeFor(o.store.rows, { groups: [], audience: "member", ...who })).items.map((item) => item.path);
  // The push after has it in the trash; the rules after that do not name it.
  await o.push(300, { rows: [OPEN, { ...HELD, path: to }], at: Date.now() });
  await o.push(400, { rows: [OPEN], at: Date.now() + 5000, alone: true });
  assert.deepEqual(listed({ scope: "team", userId: "u2" }), []);
  assert.deepEqual(listed({ scope: "private", userId: "u1" }), ["areas/plan.md"]);
});

test("the narrower of the rules at a note's earlier names is kept, without their set", async () => {
  for (const [offer, bid] of [["private", "team"], ["team", "private"]]) {
    const o = await object(TEAM_HELD);
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    await o.rename("areas/offer.md", "areas/bid.md", 250);
    await o.rename("areas/bid.md", "areas/plan.md", 300);
    const edit = (rules) => ({ ...rules, notes: [{ path: "areas/bid.md", visibility: bid }, { path: "areas/offer.md", visibility: offer }] });
    await o.push(400, { rows: [OPEN], edit, at: 1, alone: true });
    assert.equal(o.seen("areas/plan.md"), "private");
  }
});

test("a move the control plane had when it sent its rules changes nothing in them, kept without their set", async () => {
  const o = await object();
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  await o.rename("areas/offer.md", "areas/plan.md", 300);
  await o.taken();
  await o.push(400, { rows: [OPEN, TEAM_HELD], at: Date.now() + 5000, alone: true });
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a setting made here is kept where the control plane's clock is ahead", async () => {
  const o = await object(TEAM_HELD);
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.taken();
  await o.push(now + 1000, { at: Date.now() + 1500 });
  assert.equal(o.seen("areas/plan.md"), "private");
});

test("only the last word on a row is laid over: one closed, shared and opened again here is as the push has it", async () => {
  const o = await object(TEAM_HELD);
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [U2], actor: NORA }, now + 1);
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now + 2);
  await o.write("ws.write.access", { path: "areas/plan.md", base: "team", grantees: [U2], actor: NORA }, now + 3);
  await o.taken();
  const answer = await o.push(now + 1000, { rows: [OPEN, { ...TEAM_HELD, grantees: [U2] }], at: Date.now() });
  assert.equal(o.seen("areas/plan.md"), "team");
  assert.deepEqual(listOf(o), ["u2"]);
  assert.equal(answer.access.asks, undefined);
});

test("a fresh push is asked for only where one is wanted, and only so many times in a row", async () => {
  const o = await object();
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "team", actor: NORA }, now);
  const answer = await o.push(now + 1000, { rows: [OPEN, TEAM_HELD], at: now - 50 });
  assert.equal(answer.access.asks, undefined, "this push has the change");
  assert.equal(o.seen("areas/plan.md"), "team");
  for (let n = 2; n < 10; n += 1) await o.push(now + n * 1000, { at: now - 50 });
  assert.equal(asked(o), 5);
  await o.push(now + 11_000, { rows: [OPEN, TEAM_HELD], at: now - 50 });
  await o.push(now + 12_000, { at: now - 50 });
  assert.equal(asked(o), 6, "counted afresh once a push needed no other");
});

const grantsOf = (o) => o.store.access.set().rows.find((row) => row.token === NOTE).grantees;

for (const landed of [false, true]) for (const [how, was, role, kind] of [
  ["the same role", "edit", "edit", "user"],
  ["a lower role", "edit", "view", "user"],
  ["a higher role", "view", "edit", "user"],
  ["the same role, by email", "edit", "edit", "email"],
]) {
  test(`a person listed again with ${how} by somebody else has a fresh push asked for, the change ${landed ? "taken" : "waiting"}`, async () => {
    const who = { kind, id: kind === "email" ? "kim@example.com" : "u2" };
    const list = [{ ...who, role: was, grantedBy: "u1" }];
    const set = (access) => ({ ...access, granters: true });
    const o = await object();
    const now = Date.now();
    await o.push(now - 5000, { rows: [OPEN, { ...HELD, grantees: list }], set, at: now - 5000 });
    const again = [{ ...who, role }];
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now);
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: again, actor: { role: "owner", userId: "u9" } }, now + 1);
    if (landed) await o.taken();
    const behind = await o.push(now + 1000, { rows: [OPEN, { ...HELD, grantees: list }], set, at: now - 50 });
    assert.equal(behind.access.asks, true);
    // Named as given by the later person at once, with no more than the push gives them.
    assert.deepEqual(grantsOf(o), [{ ...who, role: was === "view" ? "view" : role, grantedBy: "u9" }]);
    const fresh = await o.push(now + 2000, { rows: [OPEN, { ...HELD, grantees: [{ ...again[0], grantedBy: "u9" }] }], set, at: now + 1500 });
    assert.equal(fresh.access.asks, undefined, "the push that has it needs no other");
    assert.deepEqual(grantsOf(o), [{ ...again[0], grantedBy: "u9" }]);
  });
}

for (const landed of [false, true]) {
  test(`a person taken off and listed again by the same owner keeps the later date over a push read before, the change ${landed ? "taken" : "waiting"}`, async () => {
    const who = { kind: "user", id: "u2", role: "edit", grantedBy: NORA.userId };
    const note = (grantedAt) => ({ ...HELD, grantees: [{ ...who, grantedAt }] });
    const set = (access) => ({ ...access, granters: true, dated: true });
    const o = await object();
    const now = Date.now();
    await o.push(now - 5000, { rows: [OPEN, note(7)], set, at: now - 5000 });
    assert.equal(o.store.access.set().dated, true);
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now);
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [{ kind: "user", id: "u2", role: "edit" }], actor: NORA }, now + 1);
    if (landed) await o.taken();
    const behind = await o.push(now + 1000, { rows: [OPEN, note(7)], set, at: now - 50 });
    assert.equal(behind.access.asks, true);
    assert.deepEqual(grantsOf(o), [{ ...who, grantedAt: now + 1 }]);
    const fresh = await o.push(now + 2000, { rows: [OPEN, note(now + 1)], set, at: now + 1500 });
    assert.equal(fresh.access.asks, undefined, "the push that has it needs no other");
    assert.deepEqual(grantsOf(o), [{ ...who, grantedAt: now + 1 }]);
  });
}

test("a push with no dates is held as undated, and a date given here is not laid over it", async () => {
  const o = await object();
  const now = Date.now();
  const list = [{ kind: "user", id: "u2", role: "edit", grantedBy: NORA.userId }];
  const set = (access) => ({ ...access, granters: true });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [{ kind: "user", id: "u2", role: "edit" }], actor: NORA }, now);
  const answer = await o.push(now + 1000, { rows: [OPEN, { ...HELD, grantees: list }], set, at: now - 50 });
  assert.equal(answer.access.asks, undefined, "an older control plane is not asked again for dates it does not send");
  assert.equal(o.store.access.set().dated, false);
  assert.deepEqual(grantsOf(o), list);
});

test("a person listed again by somebody else is named so with no push left to ask for", async () => {
  const list = [{ kind: "user", id: "u2", role: "edit", grantedBy: "u1" }];
  const set = (access) => ({ ...access, granters: true });
  const o = await object();
  const now = Date.now();
  await o.push(now - 5000, { rows: [OPEN, { ...HELD, grantees: list }], set, at: now - 5000 });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now);
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [{ kind: "user", id: "u2", role: "edit" }], actor: { role: "owner", userId: "u9" } }, now + 1);
  let asks = true;
  for (let n = 1; asks; n += 1) {
    assert.ok(n < 20);
    asks = (await o.push(now + 1000 * n, { rows: [OPEN, { ...HELD, grantees: list }], set, at: now - 50 })).access.asks === true;
    assert.equal(grantsOf(o)[0].grantedBy, "u9", `push ${n}`);
  }
});

test("a person moved to view here is not put back to edit by a push that says so", async () => {
  const o = await object();
  const now = Date.now();
  const edit = [{ kind: "user", id: "u2", role: "edit" }];
  await o.push(now - 5000, { rows: [OPEN, { ...HELD, grantees: edit }], at: now - 5000 });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [{ ...edit[0], role: "view" }], actor: NORA }, now);
  await o.push(now + 1000, { rows: [OPEN, { ...HELD, grantees: edit }], at: now - 50 });
  assert.equal(grantsOf(o)[0].role, "view");
});

for (const landed of [false, true]) {
  test(`a push asked for brings about no other by itself, ${landed ? "taken" : "still waiting"}`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", base: "team", actor: NORA }, now);
    assert.equal((await o.push(now + 1000, { at: now - 50 })).access.asks, true);
    const [change, ask] = o.store.mirror.pending();
    assert.equal(ask.change.op, "narrowBases");
    o.store.mirror.taken([change.seq], now);
    if (landed) o.store.mirror.taken([ask.seq], now + 5000);
    const answer = await o.push(now + 6000, { rows: [OPEN, TEAM_HELD], edit: differs, at: now + 6000 });
    assert.equal(answer.access.asks, undefined, "the rules differ still, and nothing here is unseen");
  });
}

test("a person added here is read by the name they bring until a push has them", async () => {
  const person = (id, role = "view") => ({ kind: "user", id, role });
  const note = (...grantees) => ({ ...HELD, grantees });
  const setup = async () => {
    const o = await object(note(person("ben")));
    const { sql, access, rows } = o.store;
    const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows) });
    members.put("members", ["ada", "ben", "cy"].map((id) => ({ userId: id, personalWorkspaceId: `p_${id}`, role: "member", groups: [], at: 1 })));
    const keeps = (id, name = `@#${NOTE}`) => {
      const names = members.rowGrants.names(members.member(id), new Set([name])).has(name);
      const rules = members.rowGrants.rules(members.member(id), rows.rules("member"));
      if (!name.endsWith("!edit")) assert.equal(rules.notes.find((entry) => entry.path === HELD.path).visibility === name, names, `${id}: both answers`);
      return names;
    };
    const list = (grantees, now) => o.write("ws.write.access", { path: HELD.path, grantees, actor: NORA }, now);
    await list([person("ada", "edit"), person("ben")], 200);
    // A push read before the write: it does not have ada.
    await o.push(300, { rows: [OPEN, note(person("ben"))] });
    assert.deepEqual(access.set().rows.find((row) => row.token === NOTE).grantees.map((grantee) => grantee.id), ["ben"]);
    return { ...o, keeps, list };
  };

  const o = await setup();
  assert.deepEqual(["ada", "ben", "cy"].map((id) => o.keeps(id)), [true, true, false]);
  assert.equal(o.keeps("ada", `@#${NOTE}!edit`), true);
  await o.taken();
  await o.push(400, { rows: [OPEN, note(person("ben"))], at: Date.now() + 60_000 });
  assert.equal(o.keeps("ada"), false, "the next push says who is on the list");

  // A write that says nothing of ada leaves them as they were.
  for (const [label, change] of Object.entries({
    "somebody added": (at) => at.write("ws.write.access", { path: HELD.path, grantees: [person("cy")], mode: "add", actor: NORA }, 500),
    "a setting alone": (at) => at.write("ws.write.access", { path: HELD.path, base: "team", actor: NORA }, 500),
  })) {
    const at = await setup();
    await change(at);
    assert.deepEqual(at.store.access.leftOut().map((entry) => entry.id), ["ada"], label);
    if (label !== "a setting alone") assert.equal(at.keeps("ada"), true, label);
  }

  for (const [label, change] of Object.entries({
    "the same list given again": (at) => at.list([person("ben")], 500),
    "another list": (at) => at.list([person("cy")], 500),
    "inherit": (at) => at.write("ws.write.access", { path: HELD.path, base: "inherit", actor: NORA }, 500),
    "a person dropped": (at) => at.write("ws.write.dropGrantee", { kind: "user", id: "ada", actor: NORA }, 500),
  })) {
    const at = await setup();
    await change(at);
    if (at.store.rows.rules("member").notes.some((entry) => entry.path === HELD.path && entry.visibility.startsWith("@#"))) assert.equal(at.keeps("ada"), false, label);
    assert.deepEqual(at.store.access.leftOut(), [], label);
  }
});

test("a list given is sent whole, whatever the push held says of it", async () => {
  const person = (id, role = "view") => ({ kind: "user", id, role });
  const note = (...grantees) => ({ ...HELD, grantees });
  for (const landed of [false, true]) {
    const o = await object(note(person("ben")));
    const list = (grantees, now) => o.write("ws.write.access", { path: HELD.path, grantees, actor: NORA }, now);
    const last = () => o.store.mirror.unseen(0).filter((change) => change.op === "access").at(-1).record;
    const count = () => o.store.mirror.unseen(0).length;
    await list([person("ada", "edit"), person("ben")], 200);
    if (landed) await o.taken();
    // A push read before the write: it does not have ada.
    await o.push(300, { rows: [OPEN, note(person("ben"))] });
    // A setting in between says nothing of the list.
    await o.write("ws.write.access", { path: HELD.path, base: "team", actor: NORA }, 400);
    assert.deepEqual([last().added, last().removed], [[], []]);
    // Nor does somebody added beside those on it.
    await o.write("ws.write.access", { path: HELD.path, grantees: [person("cy")], mode: "add", actor: NORA }, 450);
    // Each added with who gave it and when.
    assert.deepEqual([last().added, last().removed], [[{ ...person("cy"), grantedBy: NORA.userId, grantedAt: 450 }], []]);
    await list([person("ben")], 500);
    assert.deepEqual([last().added, last().removed], [[], [person("cy"), person("ada", "edit")]]);
    const sent = count();
    await list([person("ben")], 600);
    assert.equal(count(), sent, "said once");

    // The same for a role.
    await list([person("ben", "edit")], 700);
    await o.push(800, { rows: [OPEN, note(person("ben"))] });
    await list([person("ben")], 900);
    assert.deepEqual([last().added, last().removed], [[{ ...person("ben"), grantedBy: NORA.userId, grantedAt: 900 }], []]);

    // Another note's list says nothing of this one, nor does somebody who has since left.
    const before = async (change) => {
      await change();
      await o.push(1100, { rows: [OPEN, note(person("ben"))] });
      const held = count();
      await list([person("ben")], 1200);
      assert.equal(count(), held);
    };
    o.store.rows.put([{ id: "row-x", noteId: NEW, path: "areas/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await before(() => o.write("ws.write.access", { path: "areas/x.md", grantees: [person("cy")], actor: NORA }, 1000));
    await before(async () => {
      await list([person("ada"), person("ben")], 1300);
      await o.write("ws.write.dropGrantee", { kind: "user", id: "ada", actor: NORA }, 1400);
    });
  }
});

test("a change that takes somebody off names them, whatever the push held says of them", async () => {
  const person = (id, role = "view") => ({ kind: "user", id, role });
  const note = (...grantees) => ({ ...HELD, grantees });
  const write = (fields) => (o, now) => o.write("ws.write.access", { path: HELD.path, actor: NORA, ...fields }, now);
  const ways = {
    "the same list": write({ grantees: [person("ben")] }),
    "another list": write({ grantees: [person("cy")] }),
    "inherit": write({ base: "inherit" }),
    "leaving": (o, now) => o.write("ws.write.dropGrantee", { kind: "user", id: "ada", actor: NORA }, now),
  };
  for (const landed of [false, true]) for (const [label, change] of Object.entries(ways)) {
    const o = await object(note(person("ben")));
    await o.write("ws.write.access", { path: HELD.path, grantees: [person("ada", "edit"), person("ben")], actor: NORA }, 200);
    if (landed) await o.taken();
    // A push read before the write: it does not have ada.
    await o.push(300, { rows: [OPEN, note(person("ben"))] });
    const before = o.store.access.set().version;
    await change(o, 500);
    const { op, record } = o.store.mirror.unseen(0).at(-1);
    const told = op === "dropGrantee" ? record.id === "ada" : op === "access" && record.removed.some((grantee) => grantee.id === "ada");
    assert.ok(told, `${label}, ${landed ? "taken" : "waiting"}`);
    assert.ok(o.store.access.set().version > before, "a version of its own");
    assert.equal(record.version, o.store.access.set().version);
    assert.deepEqual(o.store.access.leftOut(), []);
    // Said once: nobody is left to take off.
    const sent = o.store.mirror.unseen(0).length;
    await ways.leaving(o, 600);
    assert.equal(o.store.mirror.unseen(0).length, sent);
  }
});

test("a person given edit here keeps it through a change that says nothing of them", async () => {
  const person = (id, role = "view") => ({ kind: "user", id, role });
  const note = (...grantees) => ({ ...HELD, grantees });
  const setup = async (listed) => {
    const o = await object(note(...listed));
    const { sql, access, rows } = o.store;
    const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows) });
    members.put("members", [{ userId: "ada", personalWorkspaceId: "p_ada", role: "member", groups: [], at: 1 }]);
    const edits = () => members.rowGrants.names(members.member("ada"), new Set([`@#${NOTE}!edit`])).size === 1;
    await o.write("ws.write.access", { path: HELD.path, grantees: [person("ada", "edit")], actor: NORA }, 200);
    // A push read before the write: it has ada as they were.
    await o.push(300, { rows: [OPEN, note(...listed)] });
    assert.equal(edits(), true);
    return { ...o, edits };
  };
  const change = (o, fields) => o.write("ws.write.access", { path: HELD.path, actor: NORA, ...fields }, 500);
  for (const [label, fields, listed, edits] of [
    ["somebody added", { grantees: [person("cy")], mode: "add" }, [person("ada")], true],
    ["a setting alone", { base: "team" }, [person("ada")], true],
    ["edit given again", { grantees: [person("ada", "edit")], mode: "add" }, [person("ada")], true],
    ["view given beside the rest, seen with view", { grantees: [person("ada")], mode: "add" }, [person("ada")], false],
    ["a list with view", { grantees: [person("ada")] }, [person("ada")], false],
    ["view given beside the rest", { grantees: [person("ada")], mode: "add" }, [], false],
  ]) {
    const o = await setup(listed);
    await change(o, fields);
    assert.equal(o.edits(), edits, label);
    const { record } = o.store.mirror.unseen(0).at(-1);
    if (!edits) assert.deepEqual(record.added, [{ ...person("ada"), grantedBy: NORA.userId, grantedAt: 500 }], `${label}: told of the role`);
    assert.deepEqual(o.store.access.leftOut().map((entry) => entry.id), edits && label !== "edit given again" ? ["ada"] : [], label);
  }
});
