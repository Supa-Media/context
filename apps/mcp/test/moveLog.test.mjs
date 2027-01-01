// A link follows its note through every move of either (SUPA-378, `docs/decisions/storage-and-credentials/moved-note-links.md`),
// over the real workspace object: its own moves, the control plane's pushes, saves, the trash and the repair's calls.
// The background queue that makes those calls is tested in `apps/convex/__tests__/nodes/movedLinks.test.ts`.
// Each rule the eight conditions name was taken out of the code once, alone, and at least one test here failed.
import assert from "node:assert/strict";
import test from "node:test";
import { world } from "./moveLinks.helpers.mjs";
import { flushMirror } from "../src/workspaceStore/mirrorFlush.js";
import { LOG_KEPT_MS, LOG_ROWS } from "../src/workspaceStore/linkSweep.js";
import { orderChanges, prepareMoveLog, stateOf } from "../src/workspaceStore/moveLog.js";
import { recordAfterEdit, recordAfterSave } from "../src/workspaceStore/linkNumbers.js";
import { editBetween, editOfBytes } from "../src/workspaceStore/noteEdit.js";
import { linkCounts, linkState } from "../src/moves/linkReplay.js";

const A = "projects/a/n.md";
const ARCHIVED = "archive/projects/a/n.md";
const T = "inbox/t.md";
const base = { [A]: "[out](../../inbox/t.md) [in](./k.md)", "projects/a/k.md": "k", [T]: "t" };
const tables = (w) => w.raw.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'ws_move%' OR name IN ('ws_link_notes', 'ws_link_state'))").toArray().map((row) => row.name);

test("an archived project's links out of it and inside it open their notes, and the log empties", async () => {
  const w = await world(base);
  const [t, k] = [w.idAt(T), w.idAt("projects/a/k.md")];
  await w.move("projects/a", "archive/projects/a");
  assert.equal(w.stats().rows, 1, "one row for the folder, however many notes it holds");
  assert.deepEqual(await w.repair(), { done: true });
  assert.equal(w.textOf(w.idAt(ARCHIVED)), "[out](inbox/t.md) [in](./k.md)");
  assert.deepEqual(w.opens(ARCHIVED), [t, k]);
  assert.equal(w.stats().rows, 0);
});

test("the target moved first, then the note, before any repair", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  await w.move(T, "inbox/old/t.md");
  await w.add(T, "a newer note at the old name");
  await w.move("projects/a", "archive/projects/a");
  await w.repair();
  assert.equal(w.opens(ARCHIVED)[0], t);
});

test("one move_many carries the note and its target, in either order", async () => {
  for (const flip of [false, true]) {
    const w = await world(base);
    const t = w.idAt(T);
    const items = [{ from: "projects/a", to: "archive/projects/a" }, { from: T, to: "inbox/deep/er/t.md" }];
    const answer = await w.client.write.moveMany({ moves: flip ? items.reverse() : items, scope: "private", groups: [], userId: null });
    assert.equal(answer.ok, true, JSON.stringify(answer));
    w.mirrored();
    assert.equal(w.stats().rows, 2);
    await w.repair();
    assert.equal(w.opens(ARCHIVED)[0], t);
  }
});

test("a link edited around, then moved again, keeps the meaning it was written with", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  // Where the old text points from the new place, a different note now stands.
  await w.add("archive/inbox/t.md", "not the one");
  await w.save(ARCHIVED, "An edit. [out](../../inbox/t.md) [in](./k.md)");
  await w.move("archive/projects/a", "archive/b");
  await w.repair();
  assert.equal(w.opens("archive/b/n.md")[0], t);
});

test("the same text added again for another note is left alone, and so is the first", async () => {
  const w = await world(base);
  await w.move("projects/a", "archive/projects/a");
  await w.add("archive/inbox/t.md", "another");
  const text = "[out](../../inbox/t.md) [in](./k.md) [new](../../inbox/t.md)";
  await w.save(ARCHIVED, text);
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), text);
  assert.deepEqual(w.marks(ARCHIVED), ["../../inbox/t.md"]);
  // Until its text leaves the note: written again after that, it is a link of its own.
  await w.save(ARCHIVED, "[in](./k.md)");
  await w.save(ARCHIVED, "[out](../../inbox/t.md)");
  assert.deepEqual(w.marks(ARCHIVED), []);
});

test("a move during the repair is still ahead of what it saves", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  let moved = false;
  await w.repair({
    between: async () => {
      if (moved) return;
      moved = true;
      await w.move("archive/projects/a", "archive/c");
      await w.move(T, "inbox/later/t.md");
      await w.add(T, "a newer note at the old name");
    },
  });
  assert.equal(moved, true);
  assert.equal(w.opens("archive/c/n.md")[0], t);
});

test("a save between the repair's read and its save refuses the save", async () => {
  for (const between of ["text", "marks"]) {
    const w = await world(base);
    const t = w.idAt(T);
    await w.move("projects/a", "archive/projects/a");
    const seen = [];
    await w.repair({
      between: async (note) => {
        if (note.path !== ARCHIVED) return;
        seen.push(w.last?.reason);
        if (seen.length > 1) return;
        if (between === "text") await w.save(ARCHIVED, "Typed meanwhile. [out](../../inbox/t.md) [in](./k.md)");
        else {
          // The same link is written once more, then taken out again.
          await w.save(ARCHIVED, `${note.text} [again](../../inbox/t.md)`);
          await w.save(ARCHIVED, note.text);
        }
      },
    });
    assert.equal(seen[1], between === "text" ? "changed" : "changed", "the first save was refused");
    if (between === "text") {
      assert.match(w.textOf(w.idAt(ARCHIVED)), /^Typed meanwhile\. \[out\]\(inbox\/t\.md\)/);
      assert.equal(w.opens(ARCHIVED)[0], t);
    } else assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A], "a mark wins over a repair that did not see it");
  }
});

test("a target its readers may not open is never named, judged again at the save", async () => {
  const w = await world(base);
  await w.move("projects/a", "archive/projects/a");
  // Lost between the read and the save.
  await w.repair({ between: async () => await w.setRules({ projects: "team", archive: "team", inbox: "private" }, 9), pages: 1 });
  assert.equal(w.last.reason, "readers");
  assert.deepEqual(w.last.blocked, [T]);
  assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A]);
});

/* --- before the log ------------------------------------------------------------------------------------------- */

test("a note that moved before the log keeps its relative links as written until their text leaves", async () => {
  const notes = { [ARCHIVED]: "[broken](../../inbox/t.md) [rooted](inbox/t.md)", [T]: "t", "projects/b/n.md": "[x](../../inbox/t.md)" };
  const w = await world(notes, { ledger: [{ from: "projects/a", to: "archive/projects/a", kind: "folder", at: 1 }] });
  const t = w.idAt(T);
  // What the broken link happens to open from where it is now is not what it was written for.
  await w.add("archive/inbox/t.md", "stranger");
  await w.move("archive/inbox/t.md", "archive/inbox/u.md");
  await w.move(T, "inbox/new/t.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), "[broken](../../inbox/t.md) [rooted](inbox/new/t.md)");
  assert.equal(w.opens("projects/b/n.md")[0], t, "a note that never moved follows as any other");
  await w.save(ARCHIVED, "[rooted](inbox/new/t.md) [mine](../../../inbox/new/t.md)");
  await w.move("inbox/new/t.md", "inbox/newer/t.md");
  await w.repair();
  assert.deepEqual(w.opens(ARCHIVED), [t, t]);
});

test("with no record of earlier moves, any note may have moved, so every relative link is left alone", async () => {
  const w = await world({ [A]: "[out](../../inbox/t.md) [rooted](inbox/t.md)", [T]: "t" }, { ledger: null });
  await w.move(T, "inbox/new/t.md");
  assert.deepEqual(await w.repair(), { done: true });
  assert.equal(w.textOf(w.idAt(A)), "[out](../../inbox/t.md) [rooted](inbox/new/t.md)");
});

test("the switch off forgets everything, and on again starts as at launch", async () => {
  const w = await world(base);
  await w.move("projects/a", "archive/projects/a");
  w.restart("off");
  assert.deepEqual(tables(w), []);
  assert.deepEqual(await w.client.links.waiting(), { served: false });
  await w.save(ARCHIVED, `${base[A]} saved while off`);
  await w.call("ws.forwarding.put", { version: 2, entries: [{ from: "projects/a", to: "archive/projects/a", kind: "folder", at: 1 }] });
  w.restart("on");
  await w.add("archive/inbox/t.md", "stranger");
  await w.move("archive/inbox/t.md", "archive/inbox/u.md");
  await w.move("archive/projects/a", "archive/z");
  await w.repair();
  assert.equal(w.textOf(w.idAt("archive/z/n.md")), `${base[A]} saved while off`, "no folder is guessed for it");
});

test("a workspace not served by its object keeps no log", async () => {
  const w = await world(base);
  await w.call("ws.home", { home: "dual" });
  assert.deepEqual(await w.call("ws.home", { home: "dual", expectedHome: "bucket" }), { home: "dual" });
  assert.deepEqual(tables(w), []);
  assert.deepEqual(await w.client.links.waiting(), { served: false });
});

/* --- a row that could not be written ---------------------------------------------------------------------------- */

test("a move the log cannot take still happens, and every link through it is left alone", async () => {
  const w = await world({ ...base, "projects/b.md": "[to a](projects/a/n.md) [other](inbox/t.md)" });
  await w.move(T, "inbox/new/t.md");
  w.db.broken = (query) => query.startsWith("INSERT INTO ws_move_log");
  await w.move("projects/a", "archive/projects/a");
  w.db.broken = null;
  assert.equal(w.stats().losses, 1);
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A]);
  assert.deepEqual(w.marks(ARCHIVED), ["../../inbox/t.md", "./k.md"]);
  assert.equal(w.textOf(w.idAt("projects/b.md")), "[to a](projects/a/n.md) [other](inbox/new/t.md)");
  assert.deepEqual(w.marks("projects/b.md"), ["projects/a/n.md"]);
});

test("a lost row during a repair refuses its save", async () => {
  const w = await world(base);
  await w.move("projects/a", "archive/projects/a");
  let first = true;
  await w.repair({
    pages: 1,
    between: async (note) => {
      if (!first || note.path !== ARCHIVED) return;
      first = false;
      w.db.broken = (query) => query.startsWith("INSERT INTO ws_move_log");
      await w.move(T, "inbox/new/t.md");
      w.db.broken = null;
    },
  });
  assert.equal(w.last.reason, "changed");
  assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A]);
});

/* --- emptying ----------------------------------------------------------------------------------------------------- */

test("the log is kept while a move waits for the mirror", async () => {
  const w = await world(base);
  const answer = await w.client.write.move({ from: "projects/a", to: "archive/projects/a", scope: "private", groups: [], userId: null });
  assert.equal(answer.ok, true);
  assert.deepEqual(await w.client.links.waiting(), { served: true, behind: true });
  assert.equal(w.stats().rows, 1);
});

/** A project archived whose link out still waits, and a note elsewhere whose link reads right. */
async function waiting() {
  const w = await world({ ...base, "projects/c.md": "[t](../inbox/t.md)" });
  await w.move("projects/a", "archive/projects/a");
  return w;
}
const early = {
  "seven days": (w) => w.raw.sql.exec("UPDATE ws_move_log SET at = at - ?", LOG_KEPT_MS),
  "ten thousand moves": (w) => {
    for (let n = 0; n <= LOG_ROWS; n += 1) w.raw.sql.exec("INSERT INTO ws_move_log (seq, src, dst, at) VALUES (?, ?, ?, ?)", 100 + n, `x/${n}`, `y/${n}`, Date.now());
    w.raw.sql.exec("UPDATE ws_move_state SET value = ? WHERE name = 'seq'", 100 + LOG_ROWS);
  },
  "a repair given up on": async (w) => await w.client.links.expire(),
};
for (const [why, make] of Object.entries(early)) {
  test(`the log empties alone after ${why}: what waits is left alone, the rest is written now`, async () => {
    const w = await waiting();
    const t = w.idAt(T);
    const links = w.raw.moveLinks;
    if (why !== "a repair given up on") assert.ok(links.wake() > Date.now(), "not before");
    await make(w);
    for (let n = 0; n < 200 && w.stats().rows > 0; n += 1) {
      const wake = links.wake();
      assert.ok(wake !== null && wake <= Date.now() + 1000, "due now");
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, wake - Date.now())));
      links.run();
      assert.ok(w.stats().rows === 0 || w.stats().rows >= 1);
    }
    assert.equal(w.stats().rows, 0);
    assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A], "no text is changed");
    assert.deepEqual(w.marks(ARCHIVED), ["../../inbox/t.md"]);
    // The mark holds; every other link follows from here.
    await w.move(T, "inbox/new/t.md");
    await w.add("archive/inbox/t.md", "stranger");
    await w.move("archive/inbox/t.md", "archive/inbox/u.md");
    await w.repair();
    assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A]);
    assert.equal(w.opens("projects/c.md")[0], t);
  });
}

test("with the switch off, a moved note's links are looked up as they were before the log", async () => {
  const asked = async (flag) => {
    const w = await world({ "projects/a/n.md": "[k](./k.md)", "projects/a/k.md": "k" }, { flag });
    const pointing = async () => (await w.client.facts({ ask: "links", sources: ["projects/a/k.md"], names: [], scope: "private", groups: [], audience: "member" })).candidates.pointing;
    assert.deepEqual(await pointing(), ["projects/a/n.md"]);
    await w.move("projects/a/n.md", "inbox/n.md");
    return await pointing();
  };
  // Until a repair rewrites its text, today's queue finds the note by the place its link was read at.
  assert.deepEqual(await asked("off"), ["inbox/n.md"]);
  // With the log on, the log knows what the link meant, and the text says something else from here.
  assert.deepEqual(await asked("on"), []);
});

test("a note read before the link index kept where links were read from is read again", async () => {
  const w = await world({ "projects/a/n.md": "[k](./k.md)", "projects/a/k.md": "k" }, { flag: "off" });
  const k = w.idAt("projects/a/k.md");
  assert.equal(w.raw.facts.linkIndexCurrent(), true);
  w.raw.sql.exec("ALTER TABLE ws_facts DROP COLUMN place");
  w.restart("on");
  // Carried with its target, so its text stays as it is, and is not read again for that.
  await w.move("projects/a", "archive/projects/a");
  await w.repair();
  await w.move("archive/projects/a/k.md", "inbox/k.md");
  await w.repair();
  assert.equal(w.opens(ARCHIVED)[0], k);
});

test("part of the log is never dropped", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  await w.move("projects", "projects-2").catch(() => {});
  await w.repair({ pages: 0 });
  const read = await w.client.links.waiting();
  assert.equal(read.rows.length, w.stats().rows);
  await w.move(T, "inbox/new/t.md");
  assert.equal(w.stats().rows >= 2, true);
  await w.repair();
  // What the Archive holds of a job folder follows that folder's new name, and its links with it.
  assert.equal(w.opens(ARCHIVED.replace("archive/projects/", "archive/projects-2/"))[0], t);
  assert.equal(w.stats().rows, 0);
});

/* --- the control plane's moves -------------------------------------------------------------------------------------- */

for (const op of ["ws.apply", "ws.rows.put"]) {
  test(`an app's move pushed by ${op} is one row, and followed like any other`, async () => {
    const w = await world(base);
    const t = w.idAt(T);
    await w.push([["projects/a", "archive/projects/a"], ["projects/a/k.md", "archive/projects/a/k.md"], ["projects/a/n.md", ARCHIVED]], { op });
    assert.equal(w.stats().rows, 1);
    await w.repair();
    assert.equal(w.opens(ARCHIVED)[0], t);
  });
}

test("notes that trade names in one push cannot be told apart, and one that takes a name just left can", async () => {
  const notes = { "projects/r.md": "[x](projects/x.md) [y](projects/y.md)", "projects/x.md": "x", "projects/y.md": "y" };
  const swap = await world(notes);
  await swap.push([["projects/x.md", "projects/y.md"], ["projects/y.md", "projects/x.md"]].map(([from, to]) => [from, to]));
  await swap.repair();
  assert.equal(swap.textOf(swap.idAt("projects/r.md")), notes["projects/r.md"]);
  assert.deepEqual(swap.marks("projects/r.md"), ["projects/x.md", "projects/y.md"]);

  const chain = await world(notes);
  const [x, y] = [chain.idAt("projects/x.md"), chain.idAt("projects/y.md")];
  await chain.push([["projects/x.md", "projects/y.md"], ["projects/y.md", "projects/z.md"]]);
  await chain.repair();
  assert.deepEqual(chain.opens("projects/r.md"), [x, y]);
});

test("moves heard out of order leave what they crossed alone", async () => {
  const w = await world({ "projects/r.md": "[x](projects/x.md)", "projects/x.md": "x", "projects/y.md": "y" });
  const x = w.idAt("projects/x.md");
  // y takes x's name; that x had left first is heard after.
  await w.push([["projects/y.md", "projects/x.md"]]);
  const [first, second] = w.raw.sql.exec("SELECT id, note_id FROM ws_rows WHERE path = 'projects/x.md' AND gone = 0").toArray();
  const mine = [first, second].find((row) => row.note_id === x);
  await w.call("ws.apply", { rows: [{ id: mine.id, noteId: x, path: "projects/z.md", kind: "file", storageKey: w.keyOf(x), at: Date.now() + 9e9, objectAt: Number.MAX_SAFE_INTEGER }], removed: [], at: Date.now() + 9e9 });
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/r.md")), "[x](projects/x.md)");
  assert.deepEqual(w.marks("projects/r.md"), ["projects/x.md"]);
});

test("a whole copy of the rows is logged by what differs", async () => {
  const w = await world({ ...base, "projects/x.md": "x" });
  const t = w.idAt(T);
  const rows = w.raw.rows.list().rows;
  const moved = rows
    .filter((row) => row.path !== "projects/x.md")
    .map((row) => (row.path === "projects/a" || row.path.startsWith("projects/a/") ? { ...row, path: `archive/${row.path}` } : row))
    .map((row) => ({ ...row, at: row.at + 1e9, objectAt: Number.MAX_SAFE_INTEGER }));
  await w.call("ws.rows.snapshot", { epoch: "e1", rows: moved, last: true, mode: "replace" });
  assert.deepEqual(w.raw.sql.exec("SELECT src, dst FROM ws_move_log ORDER BY seq").toArray().map((row) => [row.src, row.dst]), [["projects/x.md", null], ["projects/a", "archive/projects/a"]]);
  await w.repair();
  assert.equal(w.opens(ARCHIVED)[0], t);
});

test("a batch is played out folders first, and whatever never finds its place is lost", () => {
  const change = (id, from, to, kind = "file") => ({ id, from, to, kind });
  assert.deepEqual(orderChanges([change("b", "a/b", "c/x", "folder"), change("a", "a", "c", "folder")], []), [
    { from: "a", to: "c", lost: false },
    { from: "c/b", to: "c/x", lost: false },
  ]);
  assert.deepEqual(orderChanges([change("a", "a.md", "b.md")], [{ id: "z", path: "b.md" }]), [{ from: "a.md", to: "b.md", lost: true }]);
  assert.deepEqual(orderChanges([change("a", "a.md", "b.md"), change("z", "b.md", null)], [{ id: "z", path: "b.md" }]), [
    { from: "b.md", to: null, lost: false },
    { from: "a.md", to: "b.md", lost: false },
  ]);
});

test("upgrading a running move log distinguishes missing history from an empty history table", async () => {
  const { raw: { sql } } = await world(base);
  prepareMoveLog(sql, { on: true });
  assert.equal(stateOf(sql, "history"), 1);
  sql.exec("DROP TABLE ws_move_old");
  prepareMoveLog(sql, { on: true });
  assert.equal(stateOf(sql, "history"), 0);
  prepareMoveLog(sql, { on: true });
  assert.equal(stateOf(sql, "history"), 0, "recreating the table cannot recover missing moves");
});

test("emptied history older than a week is let go, and missing rows say unknown rather than never held", async () => {
  const w = await world(base);
  await w.move(T, "inbox/old/t.md");
  w.raw.sql.exec("INSERT OR REPLACE INTO ws_move_old (seq, src, dst, lost, at) VALUES (999999, 'a/old.md', 'b/new.md', 0, ?)", Date.now() - LOG_KEPT_MS - 1);
  await w.repair();
  assert.equal(w.stats().rows, 0);
  assert.equal(Number(w.raw.sql.exec("SELECT COUNT(*) AS n FROM ws_move_old WHERE seq = 999999").toArray()[0].n), 0, "an expired row is let go");
  assert.equal(Number(w.raw.sql.exec("SELECT value FROM ws_move_state WHERE name = 'history'").toArray()[0]?.value ?? -1), 0, "history is no longer complete");
});

/* --- saves ---------------------------------------------------------------------------------------------------------- */

test("an edit read by its changed lines says of every link what the whole text would", () => {
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % list.length];
  const parts = ["plain", "", "", "[a](./a.md)", "[b](./b.md) and [a](./a.md)", "[[c/d]]", "[[c/d]] `code", "`", "```", "~~~", "[open](./o.md", ")", "  ", "\"t\")", "\"[a](./a.md)\")", "[x](./a.md#h)", "[[c/d", "]]", "text [e](../e.md) more"];
  let quick = 0;
  for (let run = 0; run < 20_000; run += 1) {
    const lines = Array.from({ length: 1 + (run % 9) }, () => pick(parts));
    const before = lines.join("\n");
    const at = pick(lines.map((_, index) => index));
    const next = [...lines];
    next.splice(at, pick([0, 1, 1, 2]), ...Array.from({ length: pick([0, 1, 1, 2]) }, () => pick(parts)));
    const after = next.join("\n");
    const links = new Map([...linkCounts(before).keys()].filter(() => pick([true, false, false])).map((key) => [key, pick([{ mark: true }, { since: 3 }, { since: 1, pin: ".context/trash/x.md" }])]));
    const save = { held: { saved: 2, flag: pick([0, 0, 1, 2]), rev: 1, links }, before, after, tip: pick([2, 5]), coming: pick([true, false, false]), elsewhere: (key) => key.includes("a.md") };
    const edit = recordAfterEdit(save);
    if (edit === null) continue;
    quick += 1;
    const whole = recordAfterSave(save);
    for (const key of linkCounts(after).keys()) assert.deepEqual(linkState(edit, key), linkState(whole, key), JSON.stringify({ before, after, key }));
    for (const key of edit.links.keys()) assert.ok(linkCounts(after).has(key), JSON.stringify({ before, after, key }));
  }
  assert.ok(quick > 5_000, `${quick} edits were read by their lines`);
});

test("an edit whose changed lines do not say all is read whole", () => {
  const held = { saved: 1, flag: 0, links: new Map([["i./y.md", { since: 0 }]]) };
  const save = { held, tip: 5, coming: false, elsewhere: () => true };
  const agree = (before, after) => {
    const [whole, lines] = [recordAfterSave({ ...save, before, after }), recordAfterEdit({ ...save, before, after })];
    for (const key of linkCounts(after).keys()) assert.deepEqual(linkState(lines ?? whole, key), linkState(whole, key), `${JSON.stringify(after)}: ${key}`);
    for (const key of lines?.links.keys() ?? []) assert.ok(linkCounts(after).has(key) || held.links.has(key), `${JSON.stringify(after)} holds no ${key}`);
    return lines;
  };
  // A link closed on the next line, and the edit is of that line alone.
  agree("[y](./y.md\nno", "[y](./y.md\n) [z](./z.md)");
  agree("a [new](./n.md\nx", "a [new](./n.md\n)");
  // Inside a fence that is not itself edited, a link is code: the one outside is the only one.
  agree("```\ncode\n```\n[y](./y.md)", "```\ncode [y](./y.md)\n```\n[y](./y.md)");
  agree("```\ncode\n```\n", "```\ncode [n](./n.md)\n```\n");
  // The same text on a line that did not change.
  // One plain line that holds it is enough, however long the note.
  assert.notEqual(agree("[y](./y.md)\n\nx", "[y](./y.md)\n\nx [y](./y.md)"), null);
  assert.notEqual(agree("x\n\n[y](./y.md)", "x [y](./y.md)\n\n[y](./y.md)"), null);
  assert.notEqual(agree("x [y](./y.md)\n\n[y](./y.md)", "x\n\n[y](./y.md)"), null);
  // The other place is code, another link's title, or other words: it says nothing by itself.
  agree("```\n[y](./y.md)\n```\n\nx", "```\n[y](./y.md)\n```\n\nx [y](./y.md)");
  agree("[o](./o.md\n\"[y](./y.md)\")\n\nx", "[o](./o.md\n\"[y](./y.md)\")\n\nx [y](./y.md)");
  agree("[y](./y.md) and `code`\n\nx", "[y](./y.md) and `code`\n\nx [y](./y.md)");
  agree("see ./y.md\n\nx", "see ./y.md\n\nx [y](./y.md)");
  // Letters inside a link changed: the whole line says what it is now.
  agree("see [y](./y.md) end", "see [y](./n.md) end");
  assert.deepEqual(linkState(agree("[y](./y.md) and [z](./z.md)", "[y](./y.md) and [z](./w.md)"), "i./w.md"), { since: 5 });
});

/** `before` as the object keeps it, in pieces of `each` bytes. Reading it whole is what a long note must not need. */
function storedAs(before, each) {
  const bytes = new TextEncoder().encode(before);
  return { size: bytes.byteLength, pieces: Math.ceil(bytes.byteLength / each), piece: (n) => bytes.slice(n * each, (n + 1) * each), whole: () => assert.fail("read whole") };
}

test("an edit found from stored pieces is the one found from the two texts", () => {
  let seed = 11;
  const below = (n) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
  const parts = ["", "plain", "déjà vu — ok", "😀 [a](./a.md)", "[é](./é.md)", "\r", "[b](./b.md \"t\")", "---", "x".repeat(40), " "];
  const long = "words that fill a line of a long note\n".repeat(1_000);
  for (let run = 0; run < 6_000; run += 1) {
    const lines = Array.from({ length: 1 + below(9) }, () => parts[below(parts.length)]);
    const next = [...lines];
    next.splice(below(lines.length), below(3), ...Array.from({ length: below(3) }, () => parts[below(parts.length)]));
    const [top, tail] = run % 40 === 0 ? [long, long] : run % 40 === 1 ? ["\n".repeat(20_000), ""] : ["", ""];
    const [before, after] = [`#${top}${lines.join("\n")}${tail}`, `#${top}${next.join("\n")}${tail}`];
    const each = top || tail ? 9_973 : 1 + below(23);
    const [got, want] = [editOfBytes(storedAs(before, each), new TextEncoder().encode(after)), editBetween(before, after)];
    const said = JSON.stringify({ before: before.slice(0, 400), after: after.slice(0, 400), each });
    assert.deepEqual([got.before, got.after, got.whole()], [want.before, want.after, want.whole()], said);
    // As far back in bytes as the other is in letters: less of it where letters take more, and never none unsaid.
    assert.ok(want.above.endsWith(got.above) && (got.above !== "" || got.far || want.above === "") && (got.far || !want.far), said);
  }
});

test("a plaintext save read from stored pieces numbers its links without reading the old note whole", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/a/z.md": "Z\n",
  });
  await w.move("projects/a/z.md", "projects/b/z.md");
  const path = "projects/a/n.md";
  const key = w.keyOf(w.idAt(path));
  const before = "[in](./k.md)\n";
  const after = "[in](./k.md)\nmore [x](./z.md)\n";
  // `storedAs` reads piece by piece and fails if the old note is read whole.
  w.raw.moveLinks.numbers.beforePut(key, new TextEncoder().encode(after), storedAs(before, 4));
  const row = w.raw.sql.exec("SELECT saved, flag, rev FROM ws_link_notes WHERE key = ?", key).toArray()[0];
  assert.equal(Number(row?.flag ?? 0), 0, "a save read from pieces is not flagged");
  const added = w.raw.sql.exec("SELECT since FROM ws_link_state WHERE key = ? AND link = ?", key, "i./z.md").toArray()[0];
  assert.equal(Number(added?.since), 1, "the new link is numbered at the log's tip");
});

test("a plaintext save whose old note cannot be read whole marks its links left alone", async () => {
  const w = await world({
    "projects/a/n.md": "`code` [in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/a/z.md": "Z\n",
  });
  await w.move("projects/a/z.md", "projects/b/z.md");
  const path = "projects/a/n.md";
  const key = w.keyOf(w.idAt(path));
  const before = "`code` [in](./k.md)\n";
  const after = "`code` [in](./k.md) \n";
  // The changed line holds a backtick, so the save falls back to the whole old text, whose read fails.
  w.raw.moveLinks.numbers.beforePut(key, new TextEncoder().encode(after), storedAs(before, 4));
  const row = w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", key).toArray()[0];
  assert.equal(Number(row?.flag ?? 0), 2, "a read that failed marks the note's links left alone");
  // The stale record is not left to rewrite the link wrongly on the next repair.
  await w.move(path, "projects/b/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/b/n.md")), before);
});

test("a save whose links cannot be numbered lands, and its links are left alone", async () => {
  const w = await world(base);
  await w.move("projects/a", "archive/projects/a");
  w.db.broken = (query) => query.includes("INTO ws_link_state");
  await w.save(ARCHIVED, `${base[A]} [more](../../inbox/u.md)`);
  w.db.broken = null;
  assert.equal(w.textOf(w.idAt(ARCHIVED)), `${base[A]} [more](../../inbox/u.md)`);
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), `${base[A]} [more](../../inbox/u.md)`);
});

test("a save that fails partway leaves the link numbers as they were, with the text", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  const key = w.keyOf(w.idAt(ARCHIVED));
  const kept = () => ["ws_link_notes", "ws_link_state"].map((table) => w.raw.sql.exec(`SELECT * FROM ${table} WHERE key = ?`, key).toArray().map((row) => ({ ...row })));
  const before = kept();
  // The text's own row is the last thing a save writes.
  w.db.broken = (query) => query.includes("INTO objects ");
  await assert.rejects(async () => await w.raw.objects.put(key, "[out](inbox/t.md) and nothing else"), /disk full/);
  w.db.broken = null;
  assert.equal(w.textOf(w.idAt(ARCHIVED)), base[A]);
  assert.deepEqual(kept(), before);
  await w.repair();
  assert.equal(w.opens(ARCHIVED)[0], t);
});

/* --- the trash ------------------------------------------------------------------------------------------------------- */

for (const between of ["a repair", "the log emptied", "the log emptied alone"]) {
  test(`a target trashed, ${between}, restored, then moved, is followed`, async () => {
    const w = await world({ ...base, "projects/d.md": "d" });
    const t = w.idAt(T);
    const trashed = await w.trash(T);
    if (between === "the log emptied alone") {
      await w.client.links.expire();
      for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
    } else await w.repair({ pages: between === "a repair" ? 1 : 40 });
    if (between !== "a repair") assert.equal(w.stats().rows, 0);
    assert.equal(w.textOf(w.idAt(A)), base[A], "a link to a note in the trash keeps its text");
    assert.deepEqual(w.marks(A), []);
    await w.move("projects/a", "archive/projects/a");
    await w.repair();
    await w.restore(trashed, T);
    await w.move(T, "inbox/new/t.md");
    await w.repair();
    assert.equal(w.opens(ARCHIVED)[0], t);
  });
}

test("a target erased for good is left alone, even once another takes its name", async () => {
  const w = await world(base);
  const trashed = await w.trash(T);
  await w.repair();
  await w.erase(trashed);
  await w.repair();
  assert.deepEqual(w.marks(A), ["../../inbox/t.md"]);
  await w.add(T, "another");
  await w.move(T, "inbox/new/t.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt(A)), base[A]);
});

test("a project trashed, repaired, restored and moved keeps its links", async () => {
  const w = await world(base);
  const t = w.idAt(T);
  const trashed = await w.trash("projects/a");
  await w.move(T, "inbox/new/t.md");
  await w.repair();
  assert.deepEqual(w.marks(`${trashed}/n.md`), []);
  await w.restore(trashed, "projects/a");
  await w.move("projects/a", "archive/projects/a");
  await w.repair();
  assert.deepEqual(w.opens(ARCHIVED), [t, w.idAt("archive/projects/a/k.md")]);
});

test("an old copy counts as erased, and a note erased leaves nothing behind", async () => {
  const w = await world(base);
  await w.push([[T, ".context/old-copies/inbox/t.md"]]);
  await w.repair();
  assert.deepEqual(w.marks(A), ["../../inbox/t.md"]);
  const key = w.keyOf(w.idAt(A));
  w.raw.objects.delete(key);
  for (const table of ["ws_link_notes", "ws_link_state"]) assert.deepEqual(w.raw.sql.exec(`SELECT key FROM ${table} WHERE key = ?`, key).toArray(), []);
});

/* --- how a link is written --------------------------------------------------------------------------------------------- */

test("a target at the top level is written so no other note of its name can answer", async () => {
  const w = await world({ "projects/a/n.md": "[i](../../t.md) [[../../t]] [p](../../t.md#part)", "t.md": "t", "projects/t.md": "same name" }, { rules: { projects: "private", archive: "private" } });
  const t = w.idAt("t.md");
  await w.move("projects/a", "archive/projects/a");
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), "[i](../../../t.md) [[/t]] [p](../../../t.md#part)");
  assert.deepEqual(w.opens(ARCHIVED), [t, t, t]);
});

test("a bare name and a link in code are not this repair's", async () => {
  const text = "[[t]] `[c](../../inbox/t.md)` [web](https://example.com/a/b.md)";
  const w = await world({ ...base, [A]: text });
  await w.move("projects/a", "archive/projects/a");
  await w.repair();
  assert.equal(w.textOf(w.idAt(ARCHIVED)), text);
});

test("an access change answered does not hold the move log's link repair behind", async () => {
  const A = "projects/a/n.md";
  const ARCHIVED = "archive/projects/a/n.md";
  const T = "inbox/t.md";
  const w = await world({ [A]: "[out](../../inbox/t.md)", [T]: "t" });
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  const answer = await w.client.write.access({ path: ARCHIVED, base: "private", actor: { role: "owner", userId: "u1" } });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal((await w.client.links.waiting()).behind, true, "it does while it is queued");
  await flushMirror(w.raw, async (_workspace, changes) => ({ applied: [], skipped: changes.map((change) => ({ seq: change.seq, reason: "stopped" })) }), () => {});
  assert.equal(w.raw.mirror.accessWaits(), false, "no access change is on its way to the control plane");
  assert.notEqual((await w.client.links.waiting()).behind, true, "the repair is not held behind");
  assert.deepEqual(await w.repair(), { done: true });
  assert.deepEqual(w.opens(ARCHIVED), [t]);
  assert.equal(w.stats().rows, 0, "the log emptied");
});
