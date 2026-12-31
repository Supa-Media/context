// One delegate seat per person (`projects/delegate-seat`, SUPA-194): a person card's `delegate:` is the one bot that
// acts for that person in every area they own, set with `manage area { seat }` (`src/tools/notes/personSeat.js`) and
// read by area mail (`workspaceStore/botDirectory.js` `seatOf`, `botMail.js` `botOfArea`) and mail to a role
// (`mailRoleTo.js`). Behind CONTEXT_DELEGATE_SEAT; with it off, nothing changes. Fake names only (Tally, Quill, Rex,
// @ana, @ben).
//
// ## Sabotage record
//
// - Dropping the `seats() !== true` check in `botDirectory.js` `seatOf` fails "with the seat off, an area reads its own
//   delegate line, as before".
// - Dropping the `speakersOf(store).includes(owner)` pass in `seatChangeRefusal` fails "@ana may change her own seat".
// - Reading the first `delegate:` line by regex instead of the facts parser fails "a repeated delegate line or odd
//   spacing can't slip another member's change past the guard" (Bug Basher's find, Dec 9).
// - Returning null from `seatChangeRefusal` always fails "another member can't move @ana's seat with a plain write".
// - Dropping the owner check in `toolSetSeat` fails "a seat is only ever your own bot".
import { chooseAreas } from "./helpers/areasOn.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import mailRoles from "../../../packages/shared/src/mailRoles.cjs";
import { botOfArea } from "../src/workspaceStore/botMail.js";
import { botDirectory } from "../src/workspaceStore/botDirectory.js";
import { toolSetArea } from "../src/tools/notes/setArea.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { noteProperties } from "../src/lists/properties.js";
import { seatNames, seatOfPerson } from "../src/tools/notes/personSeat.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const { holderOfArea } = mailRoles;

// ---- The rule, pure.

test("holderOfArea: a person owner's seat wins over the area's own delegate line; with no seat the line still answers", () => {
  const seatOf = (handle) => (handle === "@ana" ? "Rex" : null);
  assert.equal(holderOfArea({ owner: "@ana", delegate: "Quill" }, seatOf), "Rex");
  assert.equal(holderOfArea({ owner: "@ana" }, seatOf), "Rex", "an area with no line reaches the seat");
  assert.equal(holderOfArea({ owner: "@ben", delegate: "Quill" }, seatOf), "Quill", "no seat: the old line is read until migrated");
  assert.equal(holderOfArea({ owner: "@ben" }, seatOf), null);
  assert.equal(holderOfArea({ owner: "Tally", delegate: "Quill" }, seatOf), "Tally", "a bot owner holds outright");
  assert.equal(holderOfArea({ owner: "@ana", delegate: "Quill" }), "Quill", "no seatOf: as before");
  assert.equal(holderOfArea({ owner: "@ana" }, () => "Tex"), null, "Tex is never a seat");
  assert.equal(holderOfArea({ owner: "@ana" }, () => "@ben"), null, "a person is never a seat");
});

// ---- The workspace object's read: botDirectory.seatOf and botOfArea.

const CARD_PROPS = {
  "bots/ana/rex/about.md": { holder: "Rex", kind: "agent", bot: "rex", belongs_to: "@ana" },
  "bots/ana/quill/about.md": { holder: "Quill", kind: "agent", bot: "quill", belongs_to: "@ana" },
  "bots/ben/tally/about.md": { holder: "Tally", kind: "agent", bot: "tally", belongs_to: "@ben" },
  "areas/people/ana.md": { kind: "person", holder: "@ana", delegate: "Rex" },
  // Anyone may edit a person card: this one points at @ana's bot.
  "areas/people/ben.md": { kind: "person", holder: "@ben", delegate: "Rex" },
};

function directory(seats) {
  const rows = { filesUnder: (prefix) => Object.keys(CARD_PROPS).filter((path) => path.startsWith(prefix)).map((path) => ({ path })) };
  const facts = { props: ({ paths }) => ({ props: paths.filter((path) => CARD_PROPS[path]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: CARD_PROPS[path] }) })) }) };
  return botDirectory({ rows, facts, areasRoot: () => "areas", seats: () => seats });
}

const area = (properties) => JSON.stringify({ properties });

test("with the seat on, mail to an area @ana owns reaches her seat, even where the area names another delegate or none", () => {
  const bots = directory("on");
  assert.equal(bots.seatOf("@ana"), "rex");
  assert.equal(botOfArea(area({ owner: "@ana", delegate: "Quill" }), bots), "rex");
  assert.equal(botOfArea(area({ owner: "@ana" }), bots), "rex");
  assert.equal(bots.mailOf(botOfArea(area({ owner: "@ana" }), bots)), "rex");
});

test("a seat that names another person's bot is no seat: the area's own line answers", () => {
  const bots = directory("on");
  assert.equal(bots.seatOf("@ben"), null);
  assert.equal(botOfArea(area({ owner: "@ben", delegate: "Tally" }), bots), "Tally");
  assert.equal(botOfArea(area({ owner: "@ben" }), bots), null);
});

test("with the seat off, an area reads its own delegate line, as before", () => {
  const bots = directory(undefined);
  assert.equal(bots.seatOf("@ana"), null);
  assert.equal(botOfArea(area({ owner: "@ana", delegate: "Quill" }), bots), "Quill");
  assert.equal(botOfArea(area({ owner: "@ana" }), bots), null);
});

// ---- The gateway: manage area { seat }, the person-card guard, mail to a role.

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
const card = (holder, handle, owner) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "${owner}"\nreach: webhook\n---\n\n# ${holder}\n`;

async function world({ seat = true, as = "@ana" } = {}) {
  const base = createMemoryStore();
  await chooseAreas(base);
  await base.put("bots/ana/rex/about.md", card("Rex", "rex", "@ana"));
  await base.put("bots/ana/quill/about.md", card("Quill", "quill", "@ana"));
  await base.put("bots/ben/tally/about.md", card("Tally", "tally", "@ben"));
  await base.put("areas/people/ana.md", "---\nkind: person\nholder: \"@ana\"\ndelegate: Quill\n---\n\n# Ana\n");
  await base.put("areas/devops/about.md", "---\nowner: \"@ana\"\ndelegate: Quill\n---\n\n# Devops\n");
  await base.put("projects/devops/mail/ben.md", "# Mail with Devops\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: `Cursor · ${as}`, clientName: "Cursor", grantId: "grant-1", name: as, role: "editor" };
  Object.defineProperty(store, "env", { value: seat ? { CONTEXT_DELEGATE_SEAT: seat === true ? "on" : seat } : {}, configurable: true });
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, base, text, props: async (key) => noteProperties((await text(key)) ?? "") };
}

const manage = (store, args) => toolSetArea(store, "team", RULES, new PrivacyOverrides(), args);
const said = (result) => result.content.map((part) => part.text).join("\n");

test("an orient call's area seats read every person card in one props read, with each person's own delegate", async () => {
  const { store, base } = await world();
  await base.put("areas/people/ben.md", '---\nkind: person\nholder: "@ben"\ndelegate: Tally\n---\n');
  const facts = store.treeFacts;
  const asked = [];
  store.treeFacts = async (request) => {
    if (request.ask === "props") asked.push([...request.paths]);
    return await facts(request);
  };
  const one = await seatNames(store, ["@ana", "@ben", "@ANA"]);
  const cardReads = asked.length;
  asked.length = 0;
  const batched = Object.assign(Object.create(store), { orientBatchedReads: true });
  const together = await seatNames(batched, ["@ana", "@ben", "@ANA"]);
  assert.deepEqual([...together], [...one]);
  assert.deepEqual([...together], [["@ana", "Quill"], ["@ben", "Tally"]]);
  // One person at a time: their person card, then every bot card again, for each person.
  assert.equal(cardReads, 4);
  // Together: both person cards in one read, and the bot cards once.
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[0], ["areas/people/ana.md", "areas/people/ben.md"]);
});

test("manage area { seat } sets @ana's own seat and missed-asks bot on her person card, with no area", async () => {
  const { store, props } = await world();
  const done = await manage(store, { seat: "Rex", dead_letter: "Quill" });
  assert.equal(done.isError, undefined, said(done));
  const card_ = await props("areas/people/ana.md");
  assert.equal(card_.delegate, "Rex");
  assert.equal(card_.dead_letter, "Quill");
  assert.equal(card_.kind, "person");
  assert.match(said(done), /@ana's executive assistant/);
});

test("manage area { seat } makes the person card when there is none", async () => {
  const { store, base, props } = await world();
  await base.delete("areas/people/ana.md");
  const done = await manage(store, { seat: "Rex" });
  assert.equal(done.isError, undefined, said(done));
  assert.equal((await props("areas/people/ana.md")).delegate, "Rex");
});

test("a seat is only ever your own bot: another person's bot, and a person are refused", async () => {
  const { store, props } = await world();
  for (const seat of ["Tally", "@ben", "Nobody"]) {
    const refused = await manage(store, { seat });
    assert.equal(refused.isError, true, `${seat} was taken`);
  }
  assert.equal((await props("areas/people/ana.md")).delegate, "Quill", "nothing written");
});

test("manage area { seat } takes no area", async () => {
  const { store } = await world();
  const refused = await manage(store, { seat: "Rex", area: "areas/devops" });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /takes no area/);
});

test("with the seat on, an area's delegate line is refused with the fix, and null still takes an old line away", async () => {
  const { store, props } = await world();
  const refused = await manage(store, { area: "areas/devops", delegate: "Rex" });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /manage area \{ seat: "Rex" \}/);
  const cleared = await manage(store, { area: "areas/devops", delegate: null });
  assert.equal(cleared.isError, undefined, said(cleared));
  assert.equal((await props("areas/devops/about.md")).delegate, undefined);
});

test("with the seat off, manage area { seat } is refused and area delegates work as before", async () => {
  const { store, props } = await world({ seat: false });
  assert.equal((await manage(store, { seat: "Rex" })).isError, true);
  const done = await manage(store, { area: "areas/devops", delegate: "Rex" });
  assert.equal(done.isError, undefined, said(done));
  assert.match(String((await props("areas/devops/about.md")).delegate), /^Rex/);
});

const write = (store, path, content, extra = {}) => toolWriteNote(store, "team", RULES, new PrivacyOverrides(), { path, content, ...extra });

test("another member can't move @ana's seat with a plain write", async () => {
  const { store, text } = await world({ as: "@ben" });
  const before = await text("areas/people/ana.md");
  const refused = await write(store, "areas/people/ana.md", before.replace("delegate: Quill", "delegate: Rex"));
  assert.equal(refused.isError, true);
  assert.match(said(refused), /only @ana may change it/);
  const gone = await write(store, "areas/people/ana.md", before.replace("delegate: Quill\n", ""));
  assert.equal(gone.isError, true, "taking the line away is a change too");
  assert.equal(await text("areas/people/ana.md"), before);
  // The rest of her card stays anyone's to edit.
  const other = await write(store, "areas/people/ana.md", `${before}\nLikes tea.\n`);
  assert.equal(other.isError, undefined, said(other));
});

test("a repeated delegate line or odd spacing can't slip another member's change past the guard", async () => {
  const { store, text } = await world({ as: "@ben" });
  const before = await text("areas/people/ana.md");
  for (const changed of [before.replace("delegate: Quill", "delegate: Quill\ndelegate: Rex"), before.replace("delegate: Quill", "delegate : Rex"), before.replace("delegate: Quill", "dead_letter: Rex\ndelegate: Quill")]) {
    const refused = await write(store, "areas/people/ana.md", changed);
    assert.equal(refused.isError, true, changed);
  }
  assert.equal(await text("areas/people/ana.md"), before);
});

test("@ana may change her own seat with a plain write", async () => {
  const { store, text } = await world({ as: "@ana" });
  const before = await text("areas/people/ana.md");
  const done = await write(store, "areas/people/ana.md", before.replace("delegate: Quill", "delegate: Rex"));
  assert.equal(done.isError, undefined, said(done));
});

test("the object's delegate-seat refusal on create is answered in its sentence, never thrown as a failure", async () => {
  const { store, text } = await world({ as: "@ana" });
  const before = await text("areas/people/ana.md");
  const message = "refused: delegate on areas/people/ana.md says who @ana's executive assistant and missed-asks bot are, and only @ana may change it. Leave that line as it is, then try again. Nothing was written.";
  const put = store.put.bind(store);
  store.put = async (path, ...rest) => {
    if (path === "areas/people/ana.md") throw Object.assign(new Error(message), { code: "SEAT_READ_ONLY" });
    return await put(path, ...rest);
  };
  const refused = await write(store, "areas/people/ana.md", before.replace("delegate: Quill", "delegate: Rex"));
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /only @ana may change it/);
  assert.equal(await text("areas/people/ana.md"), before);
});

test("with the seat off, a person card is written as before", async () => {
  const { store, text } = await world({ seat: false, as: "@ben" });
  const before = await text("areas/people/ana.md");
  const done = await write(store, "areas/people/ana.md", before.replace("delegate: Quill", "delegate: Rex"));
  assert.equal(done.isError, undefined, said(done));
});

test("mail to a role @ana holds reaches her seat, not the area's old line", async () => {
  const { store, base, text } = await world();
  await base.put("areas/people/ana.md", "---\nkind: person\nholder: \"@ana\"\ndelegate: Rex\n---\n\n# Ana\n");
  await base.put("areas/about.md","---\nmail_aliases: [devops-lead=devops]\n---\n");
  const sent = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "projects/devops/mail/ben.md", mail: { text: "Can you take this?", to: "role:devops-lead", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  const last = mail.parseMail((await text("projects/devops/mail/ben.md")) ?? "").events.filter((event) => event.kind === "mail").at(-1);
  assert.equal(last.to, "rex");
});

test("orient's area lines name the seat as the executive assistant in an area @ana owns", async () => {
  const { store, base } = await world();
  await base.put("areas/people/ana.md", "---\nkind: person\nholder: \"@ana\"\ndelegate: Rex\n---\n\n# Ana\n");
  const { areaAnswer, holderAnswer } = await import("../src/areas/area.js");
  const { AREA_ORG } = await import("../src/orient/areaOrg.js");
  const one = said(await areaAnswer(store, "team", RULES, new PrivacyOverrides(), "areas/devops", { org: AREA_ORG }));
  assert.match(one, /Executive assistant: Rex/);
  const forRex = said(await holderAnswer(store, "team", RULES, new PrivacyOverrides(), "Rex", { org: AREA_ORG }));
  assert.match(forRex, /areas\/devops\/`\) — executive assistant, acting for @ana/);
});

test("seatOn: 'on' is everyone; a list of handles is those people only; anything else is off", () => {
  const { seatOn } = mailRoles;
  assert.equal(seatOn("on", "@ana"), true);
  assert.equal(seatOn("@ana", "@ana"), true);
  assert.equal(seatOn("@ana, @kim", "kim"), true);
  assert.equal(seatOn("@ana", "@ben"), false);
  assert.equal(seatOn("off", "@ana"), false);
  assert.equal(seatOn(undefined, "@ana"), false);
  assert.equal(seatOn("@ana", ""), false);
});

test("with the seat on for @ana only, @ben's areas and card are as before", async () => {
  const { store, base, props } = await world({ seat: "@ana", as: "@ben" });
  await base.put("areas/growth/about.md", "---\nowner: \"@ben\"\ndelegate: Tally\n---\n\n# Growth\n");
  await base.put("bots/ben/sage/about.md", card("Sage", "sage", "@ben"));
  const done = await manage(store, { area: "areas/growth", delegate: "Sage" });
  assert.equal(done.isError, undefined, said(done));
  assert.match(String((await props("areas/growth/about.md")).delegate), /^Sage/);
  assert.equal((await manage(store, { seat: "Sage" })).isError, true, "@ben's seat is not on");
  const bots = { ...directory("@ana") };
  assert.equal(bots.seatOf("@ana"), "rex");
  assert.equal(directory("@ben").seatOf("@ana"), null);
});

test("Tex may hold your seat, never take your missed asks; no bot, and no old area line, answers in its place", async () => {
  const { store, props } = await world();
  const refused = await manage(store, { dead_letter: "Tex" });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /no inbox check/);
  const done = await manage(store, { seat: "tex" });
  assert.equal(done.isError, undefined, said(done));
  assert.match(said(done), /They stay on you/);
  assert.equal((await props("areas/people/ana.md")).delegate, "Tex");
  assert.equal(await seatOfPerson(store, "@ana"), null);
  assert.deepEqual([...(await seatNames(store, ["@ana"]))], [["@ana", "Tex"]]);
  assert.deepEqual([...(await seatNames(Object.assign(Object.create(store), { orientBatchedReads: true }), ["@ana"]))], [["@ana", "Tex"]]);
  CARD_PROPS["areas/people/cal.md"] = { kind: "person", holder: "@cal", delegate: "Tex" };
  assert.equal(botOfArea(area({ owner: "@cal", delegate: "Quill" }), directory("on")), null);
});

test("Tex in the position under yours comes before the bot you name, and the answer says how to change that", async () => {
  const { store } = await world();
  const positions = [
    { id: "pos-1", kind: "human", actor: "acct-ana", handle: "@ana", parent: null, title: "Lead", path: "organization/positions/lead/about.md" },
    { id: "pos-2", kind: "bot", actor: "tex", parent: "pos-1", title: "Executive assistant", path: "organization/positions/ea/about.md" },
  ];
  store.env.CONTEXT_ORG_CORE = "on";
  store.mailPositionChart = async () => ({ version: 1, authorityStale: false, issues: [], chart: { positions, links: [] } });
  assert.equal(await seatOfPerson(store, "@ana"), null);
  assert.match(said(await manage(store, { seat: "Rex" })), /^refused: Tex holds Executive assistant \(pos-2\).*to Rex instead: change `actor` in organization\/positions\/ea\/about\.md/);
  assert.doesNotMatch(said(await manage(store, { dead_letter: "Rex" })), /refused/, "missed asks are still the card's to name");
});
