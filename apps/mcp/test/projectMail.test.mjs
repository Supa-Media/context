// Project mail (`src/tools/notes/mailProject.js`, `packages/shared/src/projectMail.cjs`; Dev2, 2026-12-16: "it makes
// sense to colocate mail with the project"): each project keeps one mail note, `<project folder>/mail.md`; a line to
// `project:<id>` lands there addressed to the project's owner position, and a fresh unaddressed line in it goes to the
// owner too. Fake names only (Tally, Quill, @ana).
//
// Sabotage: make `isProjectMail` answer false (so `mail.js` never routes project mail) → every `project:` case fails
// ("project:SUPA-7 ... lands in the project's mail.md" first). Make `projectOfMailNote` answer null → the shape cases
// and "the watcher ... reads a project's mail as its folder's" fail.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { areaOfMailNote, botOfArea } from "../src/workspaceStore/botMail.js";
import { isAgentMailNote } from "../src/mail/archive.js";
import { AGENT_MAIL_NOTE } from "../src/tools/notes/mailThread.js";
import mail from "../../../packages/shared/src/mail.cjs";
import projectMail from "../../../packages/shared/src/projectMail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
const card = (holder, handle) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "@ana"\nreach: webhook\n---\n\n# ${holder}\n`;
const ABOUT = "projects/launch/about.md";
const MAIL = "projects/launch/mail.md";
const NESTED_ABOUT = "areas/product/projects/pricing/about.md";
const NESTED_MAIL = "areas/product/projects/pricing/mail.md";

/** The published chart: pos-3 (slug `product-lead`) held by the bot Tally; pos-4 held by a person. */
const POSITIONS = [
  { id: "pos-3", aliases: ["product-lead"], kind: "bot", actor: "tally", title: "Product lead", parent: null, areas: [] },
  { id: "pos-4", aliases: ["cto"], kind: "human", actor: "user-ana", title: "CTO", parent: null, areas: [] },
];

async function world({ about = "---\nid: SUPA-7\nstatus: in progress\nowner: Tally\n---\n\n# Launch\n", extra = {}, bound = [] } = {}) {
  const base = createMemoryStore();
  await base.put("bots/tally/about.md", card("Tally", "tally"));
  await base.put("bots/quill/about.md", card("Quill", "quill"));
  await base.put(ABOUT, about);
  await base.put(NESTED_ABOUT, "---\nid: SUPA-9\nstatus: in progress\nowner: Quill\nowner_position: cto\n---\n\n# Pricing\n");
  for (const [key, value] of Object.entries(extra)) await base.put(key, value);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: RULES.map(({ prefix }) => ({ prefix, visibility: "team" })), notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceSlug: "supa", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "editor" };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectFacts = async (request) => {
    if (request.ask !== "projectIdFind") return null;
    const found = { 7: [ABOUT], 9: [NESTED_ABOUT], 11: ["projects/one-note.md"] }[request.n] ?? [];
    return { paths: found };
  };
  store.mailPositionChart = async (role) => ({
    version: 3,
    issues: [],
    chart: { positions: POSITIONS },
    deliverySeat: POSITIONS.find((p) => p.id === role || p.aliases.includes(role)) ?? null,
  });
  if (bound.length) store.boundBots = bound;
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, base, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const lastMail = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail").at(-1);
const send = (store, args) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), args);

test("the shape: a project folder's mail.md is agent mail, anywhere projects sit, never in the archive", () => {
  assert.equal(projectMail.projectOfMailNote("projects/launch/mail.md"), "projects/launch");
  assert.equal(projectMail.projectOfMailNote(NESTED_MAIL), "areas/product/projects/pricing");
  assert.equal(projectMail.projectOfMailNote("projects/launch/beta/mail.md"), "projects/launch/beta", "a sub-project's own folder");
  assert.equal(projectMail.projectOfMailNote("1-projects/launch/mail.md"), "1-projects/launch");
  assert.equal(projectMail.projectOfMailNote("projects/mail.md"), null, "the projects folder itself is no project");
  assert.equal(projectMail.projectOfMailNote("notes/mail.md"), null, "a note named mail.md outside a project is ordinary");
  assert.equal(projectMail.projectOfMailNote("archive/projects/launch/mail.md"), null);
  assert.equal(projectMail.projectOfMailNote("projects/launch/mail/mail.md"), null, "a mail folder's own note is that folder's mail");
  assert.equal(projectMail.projectAddressOf("project:supa-7"), "SUPA-7");
  assert.equal(projectMail.projectAddressOf("role:pos-3"), null);
  for (const test of [AGENT_MAIL_NOTE.test, isAgentMailNote]) {
    assert.equal(test(MAIL), true);
    assert.equal(test("areas/devops/mail/ben.md"), true, "mail folders still count");
    assert.equal(test("inbox/mail/direct/pos-1--pos-2.md") || test === isAgentMailNote, true);
    assert.equal(test("projects/launch/about.md"), false);
  }
});

test("the watcher reads a project's mail as its folder's, and its owner bot hears unaddressed lines", () => {
  assert.equal(areaOfMailNote(MAIL), "projects/launch");
  assert.equal(areaOfMailNote("archive/projects/launch/mail.md"), null);
  const bots = { cardOfMail: (name) => (["tally", "quill"].includes(name) ? { name } : null), mailOf: (name) => name.toLowerCase().replace(/\s+/g, "-") };
  const props = (properties) => JSON.stringify({ properties });
  assert.equal(botOfArea(props({ id: "SUPA-7", owner: "Claude Project (co-owner Tally)" }), bots), "Tally", "the first owner name that is a bot");
  assert.equal(botOfArea(props({ id: "SUPA-7", owner: "Claude Project" }), bots), null, "a name with no bot card is nobody");
  assert.equal(botOfArea(props({ id: "SUPA-7", owner: "@ana" }), bots), null);
  assert.equal(botOfArea(props({ owner: "Tally" }), bots), "Tally", "an area's about.md reads as before");
});

test("project:SUPA-7 with no path lands in the project's mail.md, made on the first line, to its owner's position", async () => {
  const { store, text } = await world();
  const sent = await send(store, { mail: { to: "project:SUPA-7", text: "Can you take the launch checklist?", topic: "Launch checklist", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  const body = await text(MAIL);
  assert.match(body, /^# Mail with Launch/m, "made beside the project's about.md");
  assert.equal((await lastMail(text, MAIL)).to, "role:pos-3", "Tally holds pos-3, so the project's mail goes to that position");
  assert.match(said(sent), /projects\/launch\/mail\.md is SUPA-7's mail; its owner is position pos-3 \(Product lead\), so this went to role:pos-3/);
});

test("the project's id as the path (what the six tools' write mail sends for a path left out) is the project's mail", async () => {
  const { store, text } = await world();
  const sent = await send(store, { path: "SUPA-7", mail: { to: "project:SUPA-7", text: "Ready?", topic: "Ready", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, MAIL)).to, "role:pos-3");
  const { ACTIONS } = (await import("../../../packages/shared/src/texContract/toolActions.cjs")).default;
  assert.equal(ACTIONS.write.mail.take({ args: { to: "project:SUPA-7", text: "x" } }).path, "SUPA-7", "write mail fills the id in as the path");
  assert.equal(ACTIONS.write.mail.take({ args: { to: "quill", text: "x" } }).path, undefined, "any other mail still needs its path");
});

test("a nested project's owner_position wins, and a person-held position is addressed as the position", async () => {
  const { store, text } = await world();
  const sent = await send(store, { mail: { to: "project:SUPA-9", text: "Price change ready for a look", topic: "Prices", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, NESTED_MAIL)).to, "role:pos-4", "owner_position: cto names pos-4, over owner: Quill");
});

test("a fresh unaddressed line written straight into a project's mail.md goes to its owner", async () => {
  const { store, text } = await world({ extra: { [MAIL]: "# Mail with Launch\n" } });
  const sent = await send(store, { path: MAIL, mail: { text: "Is the date still Friday?", topic: "Date", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, MAIL)).to, "role:pos-3");
});

test("a line that names its reader, or everyone, goes where it says", async () => {
  const { store, text } = await world({ extra: { [MAIL]: "# Mail with Launch\n" } });
  const fyi = await send(store, { path: MAIL, mail: { to: "everyone", text: "Shipped to staging", topic: "Staging", used: 1 } });
  assert.equal(fyi.isError, undefined, said(fyi));
  assert.equal((await lastMail(text, MAIL)).to, "everyone");
  const named = await send(store, { path: MAIL, mail: { to: "role:pos-4", text: "Can you QA it?", topic: "QA", kind: "ask", used: 1 } });
  assert.equal(named.isError, undefined, said(named));
  assert.equal((await lastMail(text, MAIL)).to, "role:pos-4");
  const stranger = await send(store, { path: MAIL, mail: { to: "quill", text: "Can you QA it?", topic: "QA 2", kind: "ask", used: 1 } });
  assert.match(said(stranger), /"quill" is not a member of this note's mail/, "a bot that is not the owner joins first, as in any mail");
});

test("an owner that is a bot holding no position is mailed as that bot", async () => {
  const { store, text } = await world({ about: "---\nid: SUPA-7\nstatus: in progress\nowner: Quill\n---\n\n# Launch\n" });
  const sent = await send(store, { mail: { to: "project:SUPA-7", text: "Status?", topic: "Status", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, MAIL)).to, "quill");
});

test("refusals say the fix: unknown id, a one-note project, an owner nobody holds, a path that is not the project's", async () => {
  const { store, text } = await world({ about: "---\nid: SUPA-7\nstatus: in progress\nowner: Claude Project\n---\n\n# Launch\n" });
  const unknown = await send(store, { mail: { to: "project:SUPA-404", text: "hi", topic: "x", used: 1 } });
  assert.match(said(unknown), /no project with id SUPA-404/);
  const loose = await send(store, { mail: { to: "project:SUPA-11", text: "hi", topic: "x", used: 1 } });
  assert.match(said(loose), /is one note \(projects\/one-note\.md\), not a folder/);
  const nobody = await send(store, { mail: { to: "project:SUPA-7", text: "hi", topic: "x", used: 1 } });
  assert.match(said(nobody), /owner \(Claude Project\) holds no position in the org chart and is no bot here; set owner_position:/);
  assert.equal(await lastMail(text, MAIL), undefined, "no line was written");
  const wrongPath = await send(store, { path: "areas/devops/mail/ana.md", mail: { to: "project:SUPA-7", text: "hi", topic: "x", used: 1 } });
  assert.match(said(wrongPath), /SUPA-7's mail is projects\/launch\/mail\.md; leave path out, or pass that one/);
  const bad = await send(store, { mail: { to: "project:launch", text: "hi", used: 1 } });
  assert.match(said(bad), /to: "project:<its id>"/);
});

test("a fresh line in a project's mail whose owner nobody holds is sent as written, to everyone", async () => {
  const { store, text } = await world({ about: "---\nid: SUPA-7\nstatus: in progress\nowner: Claude Project\n---\n\n# Launch\n", extra: { [MAIL]: "# Mail with Launch\n" } });
  const sent = await send(store, { path: MAIL, mail: { text: "Notes from today", topic: "Notes", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, MAIL)).to, "everyone");
});

test("an agent's line in a project's mail says what it used, like any agent mail", async () => {
  const { store } = await world({ extra: { [MAIL]: "# Mail with Launch\n" } });
  const refused = await send(store, { path: MAIL, mail: { to: "everyone", text: "FYI", topic: "FYI" } });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /mail\.used is required/);
});

test("on the real store, an ask to the owner position in a project's mail wakes its holder and opens one obligation", async () => {
  const { createStoreAdapter } = await import("./orgCoreStore.mjs");
  const w = createStoreAdapter().create({
    actors: { Tally: { kind: "bot" }, Quill: { kind: "bot" } },
    positions: [{ id: "pos-3", holder: "Tally" }, { id: "pos-5", holder: "Quill" }],
  });
  const sent = w.write(MAIL, { from: "quill", to: "role:pos-3", mailKind: "ask", text: "[topic: Launch date] Is Friday still the date?" });
  assert.deepEqual(sent.told, ["tally"], "the owner position's holder is woken");
  const owed = w.sql.exec("SELECT position, owed_by, receipt FROM ws_obligations WHERE note_id = ?", sent.noteId).toArray();
  assert.deepEqual(owed.map((row) => [row.position, row.owed_by, row.receipt]), [["pos-3", "tally", null]], "one obligation, owed by the holder");
  // The same line in a note that is no mail note opens nothing: the project's mail.md is what makes it mail.
  const loose = w.write("projects/launch/notes.md", { from: "quill", to: "role:pos-3", mailKind: "ask", text: "[topic: Elsewhere] same ask" });
  assert.equal(w.sql.exec("SELECT COUNT(*) AS n FROM ws_obligations WHERE note_id = ?", loose.noteId).toArray()[0].n, 0);
});

// One line owed by several positions (SUPA-234, `mailAlso.js`): `also` names the others, each read from the chart.
test("project mail with also: one line to the owner position, naming the other positions after its topic", async () => {
  const { store, text } = await world();
  const sent = await send(store, { mail: { to: "project:SUPA-7", also: ["role:cto"], text: "Can you each sign off?", topic: "Sign-off", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  const line = await lastMail(text, MAIL);
  assert.equal(line.to, "role:pos-3");
  assert.deepEqual(line.also, ["role:pos-4"], "the slug is kept as its permanent id");
  assert.equal(line.topic, "Sign-off");
  assert.match(line.text, /^\[topic: Sign-off\] \[also: role:pos-4\] Can you each sign off\?$/);
});

test("also is refused for a name that is no position, in a position conversation, and on a reply by reference", async () => {
  const { store, text } = await world();
  const notRole = await send(store, { mail: { to: "project:SUPA-7", also: ["quill"], text: "x", topic: "A", kind: "ask", used: 1 } });
  assert.equal(notRole.isError, true);
  assert.match(said(notRole), /each "role:<pos-N or slug>"/);
  const unknown = await send(store, { mail: { to: "project:SUPA-7", also: ["role:pos-99"], text: "x", topic: "B", kind: "ask", used: 1 } });
  assert.equal(unknown.isError, true, said(unknown));
  const direct = await send(store, { path: "inbox/mail/direct", mail: { to: "role:pos-3", also: ["role:pos-4"], text: "x", kind: "ask" } });
  assert.equal(direct.isError, true);
  assert.match(said(direct), /between two positions/);
  const byRef = await send(store, { mail: { reply_to: "r_aaaaaaaaaaaaaaaaaaaa", also: ["role:pos-4"], text: "x" } });
  assert.equal(byRef.isError, true);
  assert.match(said(byRef), /answers one ask/);
  assert.equal(await lastMail(text, MAIL), undefined, "no line was written");
});
