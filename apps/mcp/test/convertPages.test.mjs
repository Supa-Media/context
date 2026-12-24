/**
 * The pass that turns pages into notes (`src/tools/convertPages.js`, SUPA-286), through the gateway's own door and a
 * real workspace object (`mailActWorld.mjs`): Nora owns the workspace, Kim is an editor, Lee may only read. Every page
 * here is made up, the private one included.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named check seen failing, then reverted.
 *
 *   the owner check dropped → "only an owner…" fails.
 *   the `CONTEXT_PAGE_CONVERSION` check dropped → "a dry run writes nothing…" fails.
 *   every copy kept `team` → "a private page…" fails.
 *   the note named without `freeName` → "a name already used…" fails.
 *   the page's own words not put back after a refused move → "a move that is refused…" fails.
 *   undo not comparing the note with its copy → "undo leaves an edited note…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { pageToNote } from "../../../packages/shared/src/pages/toNote.cjs";
import { PAGE_SKILL_STAMP } from "../../../packages/shared/src/pages/skill.cjs";
import { convertedNoteLink } from "../../mobile/page-viewer/viewerCore.ts";
import { seedAccess } from "../src/benchWorld/access.js";
import { actorFor } from "../src/context/identity.js";
import { addForwarding } from "../src/forwarding.js";
import { actWorld } from "./mailActWorld.mjs";

const ON = { CONTEXT_PAGE_CONVERSION: "on" };
const page = (title, body = "") => `---\ntitle: ${title}\nskill: pages-0000aaaa\ntheme: dusk\n---\n# ${title}\n\nWe meet at noon.\n\n\`\`\`compare Quotes\n- Grill House: $42 | Private room\n- Lantern: $48 | Open late\n\`\`\`\n${body}`;

const DINNER = "areas/plans/dinner.page.md";
const SECRET = "areas/plans/secret-offer.page.md";
const copyAt = (path) => `archive/pages/${path}`;
const noteAt = (path) => path.replace(/\.page\.md$/, ".md");

/** The workspace's object the control plane below answers for, one test at a time. */
let team = null;
/** The control plane a real workspace has beside its object: it takes the object's changes, and keeps where notes went. */
const away = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname;
  if (path === "/gateway/access/mirror" || path === "/gateway/rows/mirror") return Response.json({ applied: true, ok: true });
  if (path === "/gateway/tree/touch") {
    const { forwarding } = await request.json();
    const held = team.forwarding.held();
    if (Array.isArray(forwarding)) team.forwarding.put({ version: held.version + 1, entries: addForwarding(held, forwarding).entries });
    return Response.json({ ok: true });
  }
  return await away(input, init);
};

async function world(pages = { [DINNER]: page("Dinner") }, settings = ON) {
  const w = await actWorld({ settings, capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true } });
  await w.put("archive/old-plan.md", "# Old plan\n");
  for (const [path, text] of Object.entries(pages)) await w.put(path, text);
  team = w.team;
  team.forwarding.put({ version: 1, entries: [] });
  // Every folder here is the team's until somebody holds a note back; the object then decides access and moves itself.
  seedAccess(team, { bases: ["areas", "archive", "projects", "website", "tex", "bots", "inbox", "organization"].map((path) => ({ path, kind: "folder", base: "team" })) });
  const convert = async (args = {}, who = "nora") => {
    const said = await w.tool(who, "convert_pages", args);
    const json = said.text.indexOf("\n\n{");
    return { ...said, ...(json < 0 ? {} : JSON.parse(said.text.slice(json))) };
  };
  const read = (who, path) => w.tool(who, "read_note", { path });
  /** Made private by its owner, as a person would. */
  const hide = async (path) => {
    const said = await w.tool("nora", "set_visibility", { path, visibility: "private" });
    assert.equal(said.isError, false, said.text);
  };
  return { ...w, convert, read, hide };
}

test("a dry run writes nothing, is what a bare call does, and is all that works while the switch is off", async () => {
  const w = await world({ [DINNER]: page("Dinner") }, {});
  const said = await w.convert();
  assert.equal(said.isError, false, said.text);
  assert.equal(said.dryRun, true);
  assert.deepEqual(said.rows, [{ page: DINNER, note: noteAt(DINNER), copy: copyAt(DINNER), visibility: "team", blocks: 1, kept: 0, would: true }]);
  const refused = await w.convert({ dry_run: false });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /not turned on/);
  assert.equal(w.textAt(DINNER), page("Dinner"));
  assert.equal(w.textAt(copyAt(DINNER)), null);
  assert.equal(w.textAt(noteAt(DINNER)), null);
});

test("only an owner converts or counts, and is told no page's name otherwise", async () => {
  const w = await world();
  for (const who of ["kim", "lee"]) {
    for (const args of [{}, { dry_run: false }, { undo: true, dry_run: false }]) {
      const said = await w.convert(args, who);
      assert.equal(said.isError, true, `${who} ${JSON.stringify(args)}`);
      assert.doesNotMatch(said.text, /dinner/);
    }
  }
  assert.equal(w.textAt(DINNER), page("Dinner"));
});

test("a page becomes a note: words kept, the original whole in the archive, same note id, old link opens it", async () => {
  const w = await world();
  const id = w.idAt(DINNER);
  const said = await w.convert({ dry_run: false });
  assert.equal(said.isError, false, said.text);
  assert.deepEqual(said.totals, { pages: 1, skipped: 0, left: 0, renamed: 0 });
  assert.equal(w.idAt(DINNER), null);
  assert.equal(w.idAt(noteAt(DINNER)), id, "the same note, so its history, comments and shares stay with it");
  assert.equal(w.textAt(copyAt(DINNER)), page("Dinner"), "byte for byte");
  const text = w.textAt(noteAt(DINNER));
  assert.equal(text, pageToNote(page("Dinner")).text);
  assert.match(text, /We meet at noon\./);
  assert.match(text, /"Lantern","\$48","Open late"/);
  assert.doesNotMatch(text, /skill:|theme:/);
  for (const who of ["nora", "kim", "lee"]) assert.match((await w.read(who, DINNER)).text, /We meet at noon\./, who);
});

test("a page's earlier versions are still there on the note", async () => {
  const stamped = page("Dinner").replace("pages-0000aaaa", PAGE_SKILL_STAMP);
  const w = await world({ [DINNER]: stamped });
  for (const [from, to] of [["at noon", "at one"], ["at one", "at two"]]) {
    const etag = /^etag: (\S+)$/m.exec((await w.read("nora", DINNER)).text)[1];
    const saved = await w.tool("nora", "write_note", { path: DINNER, content: w.textAt(DINNER).replace(from, to), expected_etag: etag });
    assert.equal(saved.isError, false, saved.text);
  }
  const versionsAt = async (path) => (await w.tool("nora", "read_note", { path, versions: true })).text.match(/[0-9a-z@:.-]{20,}/gi) ?? [];
  const before = await versionsAt(DINNER);
  assert.ok(before.length > 0);
  assert.equal((await w.convert({ dry_run: false })).totals.pages, 1);
  const after = await versionsAt(noteAt(DINNER));
  const version = after.at(-1);
  assert.ok(after.length > before.length, "the conversion is one more version, on top of the page's own");
  assert.match((await w.tool("nora", "read_note", { path: noteAt(DINNER), version })).text, /We meet at (noon|one|two)\.[\s\S]*```compare/);
});

test("running it again changes nothing", async () => {
  const w = await world();
  await w.convert({ dry_run: false });
  const text = w.textAt(noteAt(DINNER));
  const again = await w.convert({ dry_run: false });
  assert.deepEqual(again.rows, []);
  assert.equal(w.textAt(noteAt(DINNER)), text);
  assert.equal(w.textAt(copyAt(DINNER.replace(".page.md", "-2.page.md"))), null);
  assert.equal(w.textAt(noteAt(DINNER).replace(".md", "-2.md")), null);
});

test("a run that died before the move is finished by the next one, from the same copy", async () => {
  const w = await world({ [DINNER]: pageToNote(page("Dinner")).text, [copyAt(DINNER)]: page("Dinner") });
  const said = await w.convert({ dry_run: false });
  assert.equal(said.totals.pages, 1, said.text);
  assert.equal(w.textAt(noteAt(DINNER)), pageToNote(page("Dinner")).text);
  assert.equal(w.textAt(copyAt(DINNER)), page("Dinner"));
  assert.equal(w.textAt(copyAt(DINNER.replace(".page.md", "-2.page.md"))), null);
});

test("a private page stays private, its copy too, and its old link says exactly what a missing note says", async () => {
  const w = await world({ [DINNER]: page("Dinner"), [SECRET]: page("Secret offer") });
  await w.hide(SECRET);
  const missing = "areas/plans/never-there.page.md";
  const before = { kim: await w.read("kim", SECRET), lee: await w.read("lee", SECRET) };
  const said = await w.convert({ dry_run: false });
  assert.equal(said.totals.pages, 2, said.text);
  assert.equal(said.rows.find((row) => row.page === SECRET).visibility, "private");
  for (const who of ["kim", "lee"]) {
    const nothing = await w.read(who, missing);
    assert.equal(nothing.isError, true);
    for (const path of [SECRET, noteAt(SECRET), copyAt(SECRET)]) assert.deepEqual(await w.read(who, path), nothing, `${who} ${path}`);
    assert.deepEqual(before[who], nothing, "and it said the same before");
    for (const tool of ["list_notes", "search_notes"]) {
      const listed = await w.tool(who, tool, tool === "list_notes" ? {} : { query: "secret-offer", glob: true });
      assert.doesNotMatch(listed.text, /secret-offer\.(page\.)?md/, `${who} ${tool}`);
    }
  }
  assert.match((await w.read("nora", SECRET)).text, /^visibility: private$/m);
  assert.match((await w.read("nora", copyAt(SECRET))).text, /^visibility: private$/m);
  assert.match((await w.read("nora", copyAt(DINNER))).text, /^visibility: team$/m);
});

test("a page made private after its copy was kept has that copy narrowed", async () => {
  const w = await world({ [SECRET]: page("Secret offer"), [copyAt(SECRET)]: page("Secret offer") });
  assert.equal((await w.read("kim", copyAt(SECRET))).isError, false);
  await w.hide(SECRET);
  assert.equal((await w.convert({ dry_run: false })).totals.pages, 1);
  assert.equal((await w.read("kim", copyAt(SECRET))).isError, true);
});

test("a name already used is never written over: the note takes the next free one and the old link still finds it", async () => {
  const w = await world({ [DINNER]: page("Dinner"), [noteAt(DINNER)]: "# Another dinner\n" });
  const next = noteAt(DINNER).replace(".md", "-2.md");
  assert.equal((await w.convert()).rows[0].note, next, "the dry run says so first");
  const said = await w.convert({ dry_run: false });
  assert.deepEqual([said.rows[0].note, said.rows[0].renamed], [next, true]);
  assert.equal(w.textAt(noteAt(DINNER)), "# Another dinner\n");
  assert.match((await w.read("lee", DINNER)).text, /We meet at noon\./);
});

test("a move that is refused puts the page back as it was", async () => {
  const w = await world();
  const { toolConvertPages } = await import("../src/tools/convertPages.js");
  const { loadPrivacyState } = await import("../src/privacy/state.js");
  const said = await w.called("nora", {}, async (_request, store, session) => {
    const { rules, overrides } = await loadPrivacyState(store);
    store.actor = actorFor(session);
    const move = store.objectReading.client.write.move;
    store.objectReading.client.write.move = async () => ({ ok: false, code: "TAKEN" });
    try {
      return await toolConvertPages(store, session.scope, rules, overrides, { dry_run: false });
    } finally {
      store.objectReading.client.write.move = move;
    }
  });
  assert.match(said.content[0].text, /put back as it was/);
  assert.equal(w.textAt(DINNER), page("Dinner"));
  assert.equal(w.textAt(noteAt(DINNER)), null);
});

test("undo puts a page back, words, name and access, and can be run twice; converting again works", async () => {
  const w = await world({ [DINNER]: page("Dinner"), [SECRET]: page("Secret offer") });
  await w.hide(SECRET);
  const ids = [w.idAt(DINNER), w.idAt(SECRET)];
  await w.convert({ dry_run: false });
  const dry = await w.convert({ undo: true });
  assert.equal(dry.totals.pages, 2, dry.text);
  assert.equal(w.textAt(DINNER), null, "a dry run of undo writes nothing either");
  const undone = await w.convert({ undo: true, dry_run: false });
  assert.equal(undone.totals.pages, 2, undone.text);
  assert.deepEqual([w.idAt(DINNER), w.idAt(SECRET)], ids);
  assert.equal(w.textAt(DINNER), page("Dinner"));
  assert.equal(w.textAt(SECRET), page("Secret offer"));
  assert.equal(w.textAt(noteAt(DINNER)), null);
  assert.equal((await w.read("kim", SECRET)).isError, true);
  assert.deepEqual((await w.convert({ undo: true, dry_run: false })).rows, []);
  assert.equal((await w.convert({ dry_run: false })).totals.pages, 2);
  assert.equal(w.textAt(noteAt(DINNER)), pageToNote(page("Dinner")).text);
});

test("undo leaves an edited note alone and says so", async () => {
  const w = await world();
  await w.convert({ dry_run: false });
  const etag = /^etag: (\S+)$/m.exec((await w.read("nora", noteAt(DINNER))).text)[1];
  const edited = `${pageToNote(page("Dinner")).text}\nLin is coming too.\n`;
  const saved = await w.tool("nora", "write_note", { path: noteAt(DINNER), content: edited, expected_etag: etag });
  assert.equal(saved.isError, false, saved.text);
  const said = await w.convert({ undo: true, dry_run: false });
  assert.match(said.rows[0].skipped, /edited since/);
  assert.match(w.textAt(noteAt(DINNER)), /Lin is coming too\./);
});

test("the archive, templates, the website, Tex's folder and a project's own note are left for a person", async () => {
  const project = page("Move").replace("title:", "id: TEAM-7\ntitle:");
  const held = ["archive/done.page.md", "areas/templates/trip.page.md", "website/home.page.md", "tex/plan.page.md", "projects/move.page.md"];
  const w = await world({ ...Object.fromEntries(held.map((path) => [path, path.startsWith("projects") ? project : page("Held")])), [DINNER]: page("Dinner") });
  const said = await w.convert({ dry_run: false });
  assert.deepEqual(said.rows.filter((row) => row.done).map((row) => row.page), [DINNER]);
  for (const path of held) assert.notEqual(w.textAt(path), null, path);
});

test("one run stops at its limit and the next goes on; named pages only when named", async () => {
  const paths = [1, 2, 3].map((n) => `areas/plans/p${n}.page.md`);
  const w = await world(Object.fromEntries(paths.map((path) => [path, page(path)])));
  assert.deepEqual((await w.convert({ dry_run: false, paths: [paths[2]] })).rows.map((row) => row.page), [paths[2]]);
  const first = await w.convert({ dry_run: false, limit: 1 });
  assert.deepEqual([first.totals.pages, first.totals.left], [1, 1]);
  assert.equal((await w.convert({ dry_run: false, limit: 1 })).totals.left, 0);
  assert.deepEqual(paths.map((path) => w.textAt(path)), [null, null, null]);
  for (const args of [{ paths: ["../other/x.page.md"] }, { paths: [noteAt(DINNER)] }, { limit: 0 }, { limit: 101 }]) assert.equal((await w.convert(args)).isError, true, JSON.stringify(args));
});

test("an old /p/ link only ever goes to a note in the same workspace, never to another site", () => {
  const address = { slug: "team", path: DINNER };
  for (const path of ["https://evil.example/x.md", "//evil.example/x.md", "/\\evil.example/x.md", "javascript:alert(1).md", "a?next=https://evil.example.md", "@other/secret.md"]) {
    const link = convertedNoteLink(address, path);
    const opened = new URL(link, "https://app.example");
    assert.equal(opened.origin, "https://app.example", path);
    assert.ok(opened.pathname.startsWith("/note/@team/"), `${path} → ${link}`);
    assert.equal(opened.search, "");
  }
});
