/**
 * Undoing `convert_pages` once links have followed a move, which is no person's edit (`src/moves/followedLinks.js`,
 * SUPA-286), and the two calls that must never convert: a dry run sent as text, and a sealed page.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named check seen failing, then reverted.
 *
 *   undo comparing the note's words as they are → both "undo puts back…" and "a run that died…" fail.
 *   a changed link not asked which note it names, or how it is spelled → "undo leaves a note a person edited…" fails.
 *   the forwarding ledger not asked where a link's note went → "undo puts back pages that link…" fails.
 *   undo taking the copy as it is now, its links followed → "undo puts back pages that link…" fails.
 *   `dry_run` declared a boolean → "dry_run sent as text…" fails.
 *   a sealed page not told from any other → "a sealed page is left…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { pageToNote } from "../../../packages/shared/src/pages/toNote.cjs";
import { encryptNote } from "../src/encryption.js";
import { withAreasFollowed, linkBook, withoutLinkRepairs } from "../src/moves/followedLinks.js";
import { copyAt, DINNER, noteAt, page, world } from "./convertPagesWorld.mjs";

const LUNCH = "areas/plans/lunch.page.md";
const DD = "projects/x/dd.md";
const MOVED = "projects/y/dd.md";
const REAL = { dry_run: false };
const UNDO = { undo: true, dry_run: false };
const LINKED = page("Lunch", `\nSee the [plan](/${DD}).\n`);

/** Lunch converted by a rename the object deferred, then the note it links to moved, and its link repaired behind that. */
async function deferred(text = LINKED) {
  const w = await world({ [LUNCH]: text, [DD]: "# Plan\n" });
  w.deferRenames();
  const said = await w.convert(REAL);
  assert.equal(said.totals.pages, 1, said.text);
  assert.equal(w.team.repairs.length, 1, "the rename went the control plane's way");
  assert.equal(await w.repair(), 0, "its own rename changes no link in it");
  const moved = await w.tool("nora", "move_note", { source: DD, destination: MOVED });
  assert.equal(moved.isError, false, moved.text);
  assert.equal(await w.repair(), 2, "the note, and its original in the archive");
  assert.ok(w.textAt(noteAt(LUNCH)).includes(`[plan](/${MOVED})`), "the link followed");
  return w;
}

test("undo puts back a note only a link repair changed, after a deferred rename", async () => {
  const w = await deferred();
  const undone = await w.convert(UNDO);
  assert.equal(undone.totals.pages, 1, undone.text);
  assert.equal(w.textAt(LUNCH), LINKED);
  assert.equal(w.textAt(noteAt(LUNCH)), null);
  // Undo renamed it too, so it is repaired again: the page is still known for the page it is.
  await w.repair();
  assert.deepEqual((await w.convert(UNDO)).rows, []);
});

test("undo leaves a note a person edited alone, a repaired one too", async () => {
  const w = await deferred();
  const repaired = w.textAt(noteAt(LUNCH));
  const edits = {
    "words added": `${repaired}\nLin is coming too.\n`,
    "a link to another note": repaired.replace("projects/y/dd.md", "archive/old-plan.md"),
    "a link to another place in the note": repaired.replace("projects/y/dd.md", "projects/y/dd.md#costs"),
    "a link's words": repaired.replace("[plan]", "[the plan]"),
    "a link added": `${repaired}\n[old](archive/old-plan.md)\n`,
    "a link taken out": repaired.replace("[plan](/projects/y/dd.md)", "plan"),
    "the same note named another way": repaired.replace("/projects/y/dd.md", "../../projects/y/dd.md"),
  };
  for (const [name, text] of Object.entries(edits)) {
    assert.notEqual(text, repaired, name);
    await w.save(noteAt(LUNCH), text);
    const said = await w.convert(UNDO);
    assert.match(said.rows[0].skipped, /edited since/, name);
    assert.equal(w.textAt(LUNCH), null, name);
    assert.ok(w.textAt(noteAt(LUNCH)).includes(text.slice(text.indexOf("# Lunch"))), `${name}: kept as the person left it`);
  }
});

test("undo puts back pages that link to each other, a page at a time, whichever way each link was repaired", async () => {
  const texts = {
    [DINNER]: page("Dinner", `\n[a](/${LUNCH}) [b](./lunch.page.md#menu) [[lunch.page]] [[${LUNCH.replace(".md", "")}|Lunch]]\n`),
    [LUNCH]: page("Lunch", `\n[a](${DINNER}) [b](dinner.page.md)\n`),
  };
  for (const inbound of [true, false]) {
    const w = await world(texts);
    if (!inbound) w.deferRenames();
    assert.equal((await w.convert(REAL)).totals.pages, 2);
    const moves = inbound ? [DINNER, LUNCH].map((path) => ({ from: path, to: noteAt(path) })) : undefined;
    assert.ok((await w.repair(moves, { inbound })) > 0);
    assert.notEqual(w.textAt(noteAt(LUNCH)), pageToNote(texts[LUNCH]).text, "its link followed Dinner");
    for (const left of [1, 0]) {
      const said = await w.convert({ ...UNDO, limit: 1 });
      assert.deepEqual([said.totals.pages, said.totals.left], [1, left], said.text);
    }
    assert.deepEqual({ [DINNER]: w.textAt(DINNER), [LUNCH]: w.textAt(LUNCH) }, texts);
  }
});

test("a run that died before the rename is finished though a link in it has followed since", async () => {
  const text = page("Lunch", `\n[plan](/${DD})\n`);
  const half = pageToNote(text).text.replace(`/${DD}`, "projects/y/dd.md");
  const w = await world({ [LUNCH]: half, [copyAt(LUNCH)]: text, "projects/y/dd.md": "# Plan\n" });
  w.team.forwarding.put({ version: 2, entries: [{ from: DD, to: "projects/y/dd.md", kind: "note", at: 1 }] });
  assert.equal((await w.convert(REAL)).totals.pages, 1);
  assert.equal(w.textAt(noteAt(LUNCH)), half, "the link that followed is kept");
  assert.equal(w.textAt(copyAt(LUNCH.replace(".page.md", "-2.page.md"))), null);
  assert.equal((await w.convert(UNDO)).totals.pages, 1);
  assert.equal(w.textAt(LUNCH), text);
});

test("an area line that followed its area is a repair, one changed to another area is not", () => {
  const ledger = { entries: [{ from: "areas/money", to: "areas/finance", kind: "folder", at: 1 }] };
  const book = linkBook(["areas/finance/about.md"], ledger);
  const text = "---\narea: areas/money\n---\n# Plan\n";
  assert.equal(withAreasFollowed(text, book), text.replace("money", "finance"));
  const changed = text.replace("money", "growth");
  assert.equal(withoutLinkRepairs(text, changed, { from: "a/b.md", at: "a/b.md", book }), changed);
});

test("dry_run sent as text never starts a real run", async () => {
  const w = await world();
  for (const value of ["false", "true", "False", "0", "no", 0, null, [], {}]) {
    for (const [tool, args] of [["convert_pages", { dry_run: value }], ["manage", { action: "convert_pages", args: { dry_run: value } }]]) {
      const said = await w.tool("nora", tool, args);
      assert.equal(said.isError, true, `${tool} ${JSON.stringify(value)}: ${said.text}`);
    }
  }
  assert.doesNotMatch((await w.tool("nora", "convert_pages", { dry_run: "" })).text, /Turned into notes/);
  assert.equal(w.textAt(DINNER), page("Dinner"));
  assert.equal(w.textAt(copyAt(DINNER)), null);
  const real = await w.tool("nora", "manage", { action: "convert_pages", args: { dry_run: false } });
  assert.match(real.text, /Turned into notes: 1 page\./, "the boolean still does");
});

test("a sealed page is left as it is, with the workspace's key and without it", async () => {
  const workspaceKey = Buffer.alloc(32, 7).toString("base64");
  const sealed = await encryptNote(page("Dinner"), { workspaceId: "wTeam", workspaceKey, keyId: "k1" });
  for (const key of [{ current: "k1", keys: { k1: workspaceKey } }, null]) {
    const w = await world({ [DINNER]: sealed });
    const withKey = (store) => Object.defineProperty(store, "encryptionKey", { value: key, configurable: true });
    for (const args of [{}, REAL]) {
      const said = await w.direct(args, withKey);
      assert.match(said, key ? /it is encrypted/ : /it could not be read/);
      assert.doesNotMatch(said, /We meet at noon/);
    }
    assert.equal(w.textAt(DINNER), sealed, "not a byte changed");
    assert.equal(w.textAt(copyAt(DINNER)), null, "and no plain copy made");
    assert.equal(w.textAt(noteAt(DINNER)), null);
  }
});
