/**
 * A website in its workspace's own object (`workspaceStore/serveSite.js`), on real workspace objects
 * (`mailActWorld.mjs`): what a visitor is shown, what a save and a Publish change, and everything that must leave the
 * site the moment its owner asks. Invented people and notes only.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { SITE_OPS } from "../src/workspaceStore/serveSite.js";
import { MAX_SITE_PAGES } from "../src/workspaceStore/siteScan.js";
import { actWorld } from "./mailActWorld.mjs";

const TEAM_FOLDERS = ["website", "features", "areas", "Work"];
const LOCKED = "---\ncontext_encryption: v1\n---\n\nbG9ja2Vk\n";
let w;
let team;
let site;
let version;

const rules = async ({ folders = [], notes = [], without = [] } = {}) =>
  await workspaceClient(w.env, "wTeam").rules.put(
    { etag: `r${(version += 1)}`, accessVersion: version, folders: [...TEAM_FOLDERS.filter((prefix) => !without.includes(prefix)).map((prefix) => ({ prefix, visibility: "team" })), ...folders.map((prefix) => ({ prefix, visibility: "private" }))], notes: notes.map((path) => ({ path, visibility: "private" })) },
    "member",
  );

beforeEach(async () => {
  version = 1;
  w = await actWorld({});
  team = w.team;
  // No link was made here before.
  team.takeShareLinks = async () => [];
  site = workspaceClient(w.env, "wTeam").site;
  await rules();
  await w.put("website/index.md", "---\ntitle: Atlas Studio\nnav: 1\n---\n\nHello.\n");
  await w.put("website/about.md", "---\ntitle: About us\nnav: 2\n---\n\nWe draw maps.\n");
});

const on = async () => assert.equal((await site.switch({ by: "unora", on: true })).on, true);
const ask = async (path, { userId = null, designs = false, hosts = [] } = {}) => await site.page({ path, userId, handle: "team", hosts, designs });
const open = async (path, options) => (await ask(path, options)).page;
const save = async (path, text) => await team.objects.put(`notes/${w.idAt(path)}.md`, text);
const rowOf = (path) => team.rows.byPath(path);
const moveTo = (path, to) => team.rows.put([{ ...rowOf(path), path: to, at: Date.now() }]);
const trash = (path) => team.rows.remove([rowOf(path).id], Date.now());
const copies = () => team.sql.exec("SELECT COUNT(*) AS n FROM ws_site_copies").toArray()[0].n;
const gone = async (path, options) => assert.equal((await open(path, options)).kind, "unavailable", path);

test("a website is off until its owner turns it on, which publishes it; only an owner may, and off shows nothing", async () => {
  assert.deepEqual(await ask("/"), { served: true, on: false });
  assert.deepEqual(await site.revision(), { served: true, on: false });
  for (const by of ["ukim", "ulee", "ustranger"]) assert.deepEqual(await site.switch({ by, on: true }), { served: true, ok: false, reason: "role" }, by);
  await on();
  const page = await open("/");
  assert.deepEqual([page.kind, page.title, page.markdown.trim(), page.audience], ["page", "Atlas Studio", "Hello.", "public"]);
  assert.deepEqual(page.navigation, [{ routePath: "/", title: "Atlas Studio" }, { routePath: "/about", title: "About us" }]);
  assert.match((await site.revision()).revision, /^1:[0-9a-f-]{36}:scanned$/);
  assert.equal((await site.switch({ by: "ukim", on: false })).ok, false);
  assert.equal((await site.switch({ by: "unora", on: false })).on, false);
  assert.deepEqual(await ask("/"), { served: true, on: false });
  assert.equal(team.site.versions().length, 1, "what was published is kept");
});

test("a save waits for Publish, which an owner or an editor may press and nobody else", async () => {
  await on();
  const before = await site.revision();
  await save("website/about.md", "---\ntitle: About us\n---\n\nWe draw globes.\n");
  await w.put("website/new.md", "# New\n");
  assert.match((await open("/about")).markdown, /maps/);
  await gone("/new");
  assert.deepEqual(await site.revision(), before, "a save shows a visitor nothing");
  for (const by of ["ulee", "ustranger"]) assert.equal((await site.publish({ by })).reason, "role", by);
  await gone("/new");
  const published = await site.publish({ by: "ukim" });
  assert.deepEqual([published.ok, published.published, published.problems], [true, true, []]);
  assert.match((await open("/about")).markdown, /globes/);
  assert.equal((await open("/new")).title, "New");
  assert.notDeepEqual(await site.revision(), before);
});

test("a page that asks to stop being published stops at once, whatever way it asks", async () => {
  const ways = {
    drafted: () => save("website/about.md", "---\ntitle: About us\ndraft: true\n---\n\nWe draw maps.\n"),
    "made members-only": () => save("website/about.md", "---\ntitle: About us\naudience: members\n---\n\nWe draw maps.\n"),
    "half typed, and asking": () => save("website/about.md", "---\ntitle: About us\naudience: mem\n---\n\nWe draw maps.\n"),
    "never closed, and asking": () => save("website/about.md", "---\ntitle: About us\ndraft: true\n\nWe draw maps.\n"),
    encrypted: () => save("website/about.md", LOCKED),
    "held back by name": () => rules({ notes: ["website/about.md"] }),
    "its folder made private": () => rules({ without: ["website"], folders: ["website"] }),
    moved: () => moveTo("website/about.md", "areas/about.md"),
    renamed: () => moveTo("website/about.md", "website/who.md"),
    deleted: () => trash("website/about.md"),
  };
  await on();
  for (const [how, change] of Object.entries(ways)) {
    await rules();
    if (rowOf("website/about.md") === null) await w.put("website/about.md", "");
    await save("website/about.md", "---\ntitle: About us\nnav: 2\n---\n\nWe draw maps.\n");
    await site.publish({ by: "unora" });
    assert.equal((await open("/about")).kind, "page", how);
    const before = (await site.revision()).revision;
    await change();
    const now = await open("/about");
    assert.equal(now.kind, "unavailable", how);
    assert.ok(!now.navigation.some(({ routePath }) => routePath === "/about"), `${how}: and its name leaves the menu`);
    assert.notEqual((await site.revision()).revision, before, `${how}: a copy kept at the edge is out of date`);
    if (how !== "its folder made private") assert.equal((await open("/")).kind, "page", `${how}: the rest of the site stands`);
    for (const path of ["website/who.md", "areas/about.md"]) if (rowOf(path) !== null) trash(path);
  }
});

test("a page held back or locked loses its published words from every version; a deleted one keeps them to go back to", async () => {
  await on();
  await save("website/about.md", "# About, again\n");
  await site.publish({ by: "unora" });
  assert.equal(copies(), 3);
  trash("website/about.md");
  await gone("/about");
  assert.equal(copies(), 3);
  assert.ok(team.site.versions().every(({ pages }) => pages.some(({ path }) => path === "website/about.md")));
  await w.put("website/about.md", "# Back\n");
  await rules({ notes: ["website/about.md"] });
  await gone("/about");
  assert.equal(copies(), 1, "only the page that still stands");
  assert.ok(team.site.versions().every(({ pages }) => pages.every(({ path }) => path !== "website/about.md")));
});

test("one broken page holds the whole release and takes nothing down", async () => {
  await on();
  await save("website/about.md", "---\ntitle: About us\nnav: soon\n---\n\nHalf typed.\n");
  await save("website/index.md", "# Changed\n");
  const held = await site.publish({ by: "unora" });
  assert.deepEqual([held.ok, held.published, held.problems.map(({ objectKey }) => objectKey)], [true, false, ["website/about.md"]]);
  assert.match((await open("/about")).markdown, /maps/);
  assert.equal((await open("/")).title, "Atlas Studio");
  assert.equal(team.site.versions().length, 1);
});

test("a site's first release starts with its sound pages and says what is wrong with the others", async () => {
  await w.put("website/broken.md", "---\nnav: soon\n---\n\n");
  const started = await site.switch({ by: "unora", on: true });
  assert.deepEqual(started.problems.map(({ objectKey }) => objectKey), ["website/broken.md"]);
  assert.equal((await open("/")).kind, "page");
  await gone("/broken");
});

test("a members-only page asks a stranger to sign in, opens for a member, and is not there for anybody else", async () => {
  await w.put("website/team.md", "---\ntitle: Rota\naudience: members\nnav: 3\n---\n\nUnora on Monday.\n");
  await on();
  const stranger = await open("/team");
  assert.deepEqual([stranger.kind, stranger.title, stranger.markdown], ["authentication_required", undefined, undefined]);
  assert.ok(!JSON.stringify(stranger).includes("Rota"));
  await gone("/team", { userId: "ustranger" });
  assert.match((await open("/team", { userId: "ulee" })).markdown, /Monday/);
  assert.equal((await open("/")).memberParts, true);
});

test("five versions are kept, and the words of a page nobody changed are kept once", async () => {
  await on();
  for (let at = 0; at < 7; at += 1) {
    await save("website/about.md", `# About ${at}\n`);
    await site.publish({ by: "unora" });
  }
  assert.deepEqual(team.site.versions().map(({ revision }) => revision), [8, 7, 6, 5, 4]);
  assert.equal(copies(), 6);
});

test("a page that names a folder publishes its notes, and never one the workspace holds back", async () => {
  await w.put("website/features.md", "---\ntitle: Features\nfolder: features\n---\n\nWhat it does.\n");
  await w.put("features/forms.md", "---\ntitle: Forms\ndescription: Ask anybody\n---\n\nForms.\n");
  await w.put("features/pay.md", "# Pay\n");
  await w.put("features/secret/plan.md", "# Plan\n");
  await rules({ folders: ["features/secret"], notes: ["features/pay.md"] });
  await on();
  assert.equal((await open("/features/forms")).title, "Forms");
  const listed = (await open("/features")).markdown;
  assert.match(listed, /- \[Forms\]\(\/features\/forms\) — Ask anybody/);
  for (const path of ["/features/pay", "/features/secret/plan"]) await gone(path);
  assert.ok(!/Pay|Plan/.test(listed));
  // One more note in the folder waits for Publish, and the page that no longer names the folder takes them all.
  await w.put("features/tables.md", "# Tables\n");
  await gone("/features/tables");
  await save("website/features.md", "---\ntitle: Features\n---\n\nWhat it does.\n");
  await gone("/features/forms");
  assert.equal((await open("/features")).title, "Features");
});

test("a page links to what a visitor may open, and nothing else becomes an address", async () => {
  await w.put("areas/shared.md", "# Shared\n");
  await w.put("areas/closed.md", "# Closed\n");
  await w.put("website/Summer Camp.md", "# Summer\n");
  await save("website/index.md", "[[about]] [[Summer Camp]] [[shared]] [[closed]] [file](paste-0123456789abcdef.pdf)\n");
  const made = await workspaceClient(w.env, "wTeam").shareLinks.change({ by: "unora", kind: "make", link: { path: "areas/shared.md", audience: "anyone" } });
  assert.equal(made.ok, true, JSON.stringify(made));
  await on();
  const { markdown, incomplete } = await open("/");
  assert.equal(incomplete, undefined);
  assert.match(markdown, /\[about\]\(\/about\)/);
  assert.match(markdown, /\(\/Summer%20Camp\)/);
  assert.match(markdown, /\[shared\]\(\/s\//);
  assert.match(markdown, /\[\[closed\]\]/);
  for (const path of ["/summer-camp", "/Summer Camp", "/about.md"]) assert.equal((await open(path)).kind, "page", path);
  assert.equal((await open("/index")).routePath, "/");
});

test("a list on a page shows pages as they were published, and a members-only one to members alone", async () => {
  await w.put("website/blog/one.md", "---\ntitle: One\nowner: Nora\n---\n\n# One\n");
  await w.put("website/blog/two.md", "---\ntitle: Two\naudience: members\n---\n\n# Two\n");
  await save("website/index.md", "```list\nfrom: website/blog\nshow: owner\n```\n");
  await on();
  await save("website/blog/one.md", "---\ntitle: One\nowner: Kim\n---\n\n# One\n");
  const seen = (await open("/")).markdown;
  assert.match(seen, /Nora/);
  assert.ok(!/Kim|two/i.test(seen), seen);
  assert.match((await open("/", { userId: "ulee" })).markdown, /Two/);
});

test("code notes dress a page where the site may use them, as they were published, and a page of HTML needs them", async () => {
  await w.put("website/layout.html.md", "```html\n<main>{{content}}</main>\n```\n");
  await w.put("website/cards.html.md", "```html\n<section>{{content}}</section>\n```\n");
  await w.put("website/site.css.md", "```css\nbody { color: red }\n```\n");
  await w.put("website/hello.html.md", "```html\n<h1>Hi</h1>\n```\n");
  await save("website/about.md", "---\ntitle: About us\nlayout: cards\n---\n\nWe draw maps.\n");
  const started = await site.switch({ by: "unora", on: true });
  assert.deepEqual(started.problems, []);
  assert.equal((await open("/about")).look, undefined);
  await gone("/hello");
  const look = async (path) => (await open(path, { designs: true })).look.notes.map(({ role }) => role);
  assert.deepEqual(await look("/about"), ["layout", "frame", "style"]);
  assert.deepEqual(await look("/"), ["frame", "style"]);
  const html = await open("/hello", { designs: true });
  assert.deepEqual([html.markdown, /<h1>Hi/.test(html.look.page)], ["", true]);
  // Another page's unpublished words never take a layout away from the page that was published with it.
  await save("website/about.md", "---\ntitle: About us\n---\n\nWe draw maps.\n");
  assert.deepEqual(await look("/about"), ["layout", "frame", "style"]);
  await gone("/cards", { designs: true });
  trash("website/site.css.md");
  assert.deepEqual(await look("/"), ["frame"]);
});

test("the website is the folder doing that job, wherever it is, and keeps its addresses when it moves", async () => {
  await on();
  team.rows.put([{ id: "d-work", path: "Work", kind: "folder", at: 1 }]);
  team.rows.put([{ ...rowOf("website"), path: "Work/site", role: "website", at: Date.now() }]);
  assert.match((await open("/about")).markdown, /maps/);
  await team.objects.put(`notes/${rowOf("Work/site/about.md").noteId}.md`, "# Moved\n");
  await site.publish({ by: "unora" });
  assert.equal((await open("/about")).title, "Moved");
  await rules({ folders: ["Work/site"] });
  await gone("/about");
});

test("a website folder moved into a private one is off at once, with no rule and no note changed", async () => {
  await rules({ folders: ["Priv"] });
  await on();
  assert.equal((await open("/about")).kind, "page");
  team.rows.put([{ id: "d-priv", path: "Priv", kind: "folder", at: 1 }]);
  team.rows.put([{ ...rowOf("website"), path: "Priv/site", role: "website", at: Date.now() }]);
  await gone("/about");
});

test("a page whose note can't be read is incomplete, never gone: nothing is taken down for it", async () => {
  await on();
  const key = `notes/${w.idAt("website/about.md")}.md`;
  const kept = team.objects.get(key).body;
  team.objects.delete(key);
  const now = await open("/about");
  assert.deepEqual([now.kind, now.incomplete], ["unavailable", true]);
  assert.equal((await open("/about")).incomplete, true, "and again, for as long as it can't be read");
  assert.equal((await open("/")).kind, "page");
  await assert.rejects(site.publish({ by: "unora" }));
  await team.objects.put(key, kept);
  assert.equal((await open("/about")).kind, "page");
});

test("a folder's page that can't be read keeps the notes it brought in, and each may still leave for itself", async () => {
  await w.put("website/features.md", "---\ntitle: Features\nfolder: features\n---\n\nWhat it does.\n");
  for (const name of ["forms", "pay", "team", "old"]) await w.put(`features/${name}.md`, `# ${name}\n`);
  await on();
  const key = `notes/${w.idAt("website/features.md")}.md`;
  const kept = team.objects.get(key).body;
  team.objects.delete(key);
  await rules({ notes: ["features/pay.md"] });
  await save("features/team.md", "---\naudience: members\n---\n\n# team\n");
  trash("features/old.md");
  assert.equal((await open("/features/forms")).kind, "page");
  for (const name of ["pay", "team", "old"]) await gone(`/features/${name}`);
  await team.objects.put(key, kept);
  assert.equal((await open("/features/forms")).kind, "page");
});

test("another page that can't be read keeps nothing a readable one withdrew", async () => {
  await w.put("website/features.md", "---\ntitle: Features\nfolder: features\n---\n\nWhat it does.\n");
  await w.put("features/forms.md", "# Forms\n");
  await on();
  team.objects.delete(`notes/${w.idAt("website/about.md")}.md`);
  assert.equal((await open("/features/forms")).kind, "page");
  await save("website/features.md", "---\ntitle: Features\n---\n\nWhat it does.\n");
  await gone("/features/forms");
});

test("the revision moves when a note a page links to stops being anybody's, or says something else", async () => {
  await w.put("areas/shared.md", "---\nowner: Nora\n---\n\n# Shared\n");
  await save("website/index.md", "[[shared]]\n\n```list\nfrom: areas\nshow: owner\n```\n");
  const links = workspaceClient(w.env, "wTeam").shareLinks;
  await links.change({ by: "unora", kind: "make", link: { path: "areas/shared.md", audience: "anyone" } });
  await on();
  let before = null;
  const moved = async (how) => {
    const { revision } = await site.revision();
    assert.notEqual(revision, before, how);
    assert.equal((await site.revision()).revision, revision, `${how}: and then stands`);
    before = revision;
  };
  await moved("on");
  assert.match((await open("/")).markdown, /\(\/s\/[^]*Nora/);
  await save("areas/shared.md", "---\nowner: Kim\n---\n\n# Shared\n");
  await moved("edited");
  await rules({ notes: ["areas/shared.md"] });
  await moved("held back");
  assert.ok(!/\(\/s\/|Kim/.test((await open("/")).markdown));
  await rules();
  await moved("given back");
  await save("areas/shared.md", LOCKED);
  await moved("locked");
  assert.ok(!/\(\/s\//.test((await open("/")).markdown));
});

test("while nobody can say what is linked, a page is incomplete", async () => {
  team.takeShareLinks = async () => { throw new Error("away"); };
  await on();
  assert.deepEqual([(await open("/")).kind, (await open("/")).incomplete], ["page", true]);
});

test("an address two pages would clean to is at neither, and a short link of that name keeps it", async () => {
  await w.put("website/Summer Camp.md", "# Summer\n");
  await w.put("website/Open Day.md", "# Open\n");
  await w.put("website/Open  Day.md", "# Open too\n");
  await w.put("areas/shared.md", "# Shared\n");
  await on();
  await gone("/open-day");
  assert.equal((await open("/summer-camp")).title, "Summer");
  const links = workspaceClient(w.env, "wTeam").shareLinks;
  const made = await links.change({ by: "unora", kind: "make", link: { path: "areas/shared.md", audience: "anyone" } });
  const named = await links.change({ by: "unora", kind: "name", shareId: made.link?.shareId ?? made.shareId, slug: "summer-camp" });
  assert.equal(named.ok, true, JSON.stringify([made, named]));
  await gone("/summer-camp");
});

test("a stranger's page leaves out a members-only stylesheet, and the homepage's own blocks", async () => {
  await w.put("website/site.css.md", "---\naudience: members\n---\n\n```css\nbody { color: red }\n```\n");
  await save("website/index.md", "Hello.\n\n```join\n```\n\n```cast\n```\n");
  await on();
  assert.equal((await open("/", { designs: true })).look, undefined);
  assert.equal((await open("/", { designs: true, userId: "ulee" })).look.notes.length, 1);
  assert.ok(!/```/.test((await open("/")).markdown));
});

test("a layout nobody names any more takes no folder note's address before Publish", async () => {
  await save("website/index.md", "---\ntitle: Atlas Studio\nfolder: features\n---\n\nHello.\n");
  await w.put("features/cards.md", "# Cards\n");
  await w.put("website/cards.html.md", "```html\n<section>{{content}}</section>\n```\n");
  await save("website/about.md", "---\ntitle: About us\nlayout: cards\n---\n\nWe draw maps.\n");
  await on();
  assert.equal((await open("/cards")).title, "Cards");
  await save("website/about.md", "---\ntitle: About us\n---\n\nWe draw maps.\n");
  assert.equal((await open("/cards")).title, "Cards");
});

test("a site that is off publishes nothing, and while its notes are moving visitors see it and nobody changes it", async () => {
  assert.deepEqual(await site.publish({ by: "unora" }), { served: true, ok: false, reason: "off" });
  await on();
  const hosting = team.hosting;
  team.hosting = { ...hosting, closed: () => true, get: () => ({ place: "held" }) };
  assert.equal((await open("/")).kind, "page");
  assert.deepEqual(await site.publish({ by: "unora" }), { served: false });
  assert.deepEqual(await site.switch({ by: "unora", on: false }), { served: false });
  team.hosting = { ...hosting, closed: () => true, get: () => ({ place: "mac" }) };
  assert.deepEqual(await ask("/"), { served: false });
  team.hosting = hosting;
  team.rows.setHome("bucket");
  assert.deepEqual(await ask("/"), { served: false });
});

test("switched off while it was publishing, a site stays off", async () => {
  await on();
  await Promise.all([site.publish({ by: "unora" }), ask("/"), site.switch({ by: "unora", on: false }), site.publish({ by: "unora" }), ask("/")]);
  assert.deepEqual(await ask("/"), { served: true, on: false });
});

test("a site past its size is refused whole, and with no rules held nothing is judged", async () => {
  await on();
  for (let at = 0; at < MAX_SITE_PAGES; at += 1) await w.put(`website/many/${at}.md`, "# One\n");
  await assert.rejects(site.publish({ by: "unora" }));
  assert.equal((await open("/")).kind, "page");
  team.sql.exec("DELETE FROM ws_meta WHERE name = 'rules:member'");
  assert.deepEqual(await ask("/"), { served: false });
  assert.deepEqual(await site.publish({ by: "unora" }), { served: false });
});

test("every website call is the gateway's own: the control plane's door has none of them", async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const through = async (op) => {
    const request = new Request("https://gateway.test/internal/workspace-store", { method: "POST", headers: { authorization: `Bearer ${w.env.GATEWAY_SECRET}`, "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ home: "object" }) });
    return (await handleWorkspaceStoreDoor(request, w.env, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "wTeam", owners: [] }) } })).status;
  };
  assert.equal(await through("ws.home"), 200, "the same call, for an op the control plane may ask");
  for (const op of Object.values(SITE_OPS)) assert.equal(await through(op), 403, op);
});
