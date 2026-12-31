import assert from "node:assert/strict";
import { test } from "node:test";

import { grantsForFiles } from "../src/organization/authorityBinding.js";
import { organizationFiles } from "../src/organization/organizationFiles.js";
import { noteProperties } from "../src/lists/properties.js";
import { sessionFromPayload } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const root = "organization/positions";
const position = (kind, actor, extra = "") => `---\nkind: ${kind}\nactor: ${actor}\n${extra}---\n`;

function fixture(extra = {}, scopes = ["context:read"], mailSeats = null) {
  const files = {
    [root + "/lead.md"]: position("human", "reader", "title: Team lead\n"),
    [root + "/reviewer.md"]: position("bot", "review-bot", "reports_to: lead\n"),
    [root + "/hidden.md"]: position("human", "hidden-actor"),
    "areas/product/about.md": "---\nposition: reviewer\nmetrics: [Cycle time, Quality]\n---",
    "areas/hidden/about.md": "---\nposition: reviewer\nmetrics: [Hidden metric]\n---",
    ...extra,
  };
  const opened = [];
  const listed = [];
  const asked = [];
  const session = sessionFromPayload({
    actorUserId: "reader", clientId: "context_console", grantId: "grant",
    workspaces: [{ workspaceId: "ws", slug: "example", role: "editor", kind: "shared" }],
    defaultWorkspaceId: "ws", scopes,
  }, null, "token");
  const client = { readDecision: async () => ({ ok: true, decision: { version: 0, record: { mailSeats, links: [] } } }) };
  const store = withPrivacyAuthority({
    env: { CONTEXT_POSITION_ACTOR_LINKS: "on" },
    ...(mailSeats === null ? {} : { objectReading: { home: "object", workspaceId: session.workspaceId, scope: "team", userId: session.actorUserId, client } }),
    actor: { workspaceId: session.workspaceId, userId: session.actorUserId },
    async treeManifest({ folder, ...narrowing }) {
      listed.push(folder);
      asked.push({ folder, ...narrowing });
      return { served: true, cursor: null, entries: Object.keys(files)
        .filter((path) => path.startsWith(folder + "/")).map((path) => ({ path })) };
    },
    async head(key) {
      return Object.hasOwn(files, key) ? { etag: "v1", size: files[key].length } : null;
    },
    async get(key) {
      opened.push(key);
      return Object.hasOwn(files, key) ? { etag: "v1", size: files[key].length, text: async () => files[key] } : null;
    },
  }, {
    rules: {
      accessVersion: 1, etag: "privacy", folders: [root, "areas", "bots"].map((prefix) => ({ prefix, visibility: "team" })),
      notes: [root + "/hidden.md", "areas/hidden/about.md"].map((path) => ({ path, visibility: "private" })),
    },
  });
  return { session, store, opened, listed, asked };
}

test("projects readable position notes and area metrics without opening hidden files", async () => {
  const { session, store, opened, listed } = fixture({
    [root + "/orphan.md"]: position("bot", "orphan-bot", "reports_to: hidden\n"),
    [root + "/vacant.md"]: "---\nkind: human\n---\n",
  });
  const result = await organizationFiles({ store, session });
  assert.deepEqual(result, {
    positions: [
      { id: "lead", title: "Team lead", kind: "human", actor: "reader", parent: null, areas: [], metrics: [], path: root + "/lead.md", etag: "v1", noteWritable: false },
      { id: "orphan", title: "orphan", kind: "bot", actor: "orphan-bot", parent: null, areas: [], metrics: [], path: root + "/orphan.md", etag: "v1", noteWritable: false },
      { id: "reviewer", title: "reviewer", kind: "bot", actor: "review-bot", parent: "lead", areas: ["product"], metrics: ["Cycle time", "Quality"], path: root + "/reviewer.md", etag: "v1", noteWritable: false },
      { id: "vacant", title: "vacant", kind: "human", actor: null, parent: null, areas: [], metrics: [], path: root + "/vacant.md", etag: "v1", noteWritable: false },
    ],
    issues: [],
    canCreate: false,
  });
  assert.ok(opened.includes(root + "/lead.md"));
  assert.ok(!opened.some((path) => path.includes("hidden")));
  assert.deepEqual(listed, [root, "areas"]);
});

test("markdownReads gives the same chart from the stored Markdown, without read_note's lookups", async () => {
  const extra = { [root + "/orphan.md"]: position("bot", "orphan-bot", "reports_to: hidden\n") };
  const plain = fixture(extra);
  const expected = await organizationFiles({ store: plain.store, session: plain.session });
  const markdown = fixture(extra);
  let heads = 0;
  const head = markdown.store.head;
  markdown.store.head = async (key) => { heads += 1; return head.call(markdown.store, key); };
  assert.deepEqual(await organizationFiles({ store: markdown.store, session: markdown.session, markdownReads: true }), expected);
  assert.ok(!markdown.opened.some((path) => path.includes("hidden")));
  assert.equal(heads, 0);
});

test("does not read the areas tree when there are no visible positions", async () => {
  const { session, store, listed } = fixture({
    [root + "/lead.md"]: "",
    [root + "/reviewer.md"]: "",
  });
  assert.deepEqual((await organizationFiles({ store, session })).positions, []);
  assert.deepEqual(listed, [root]);
});

test("a linked bot card is the object's to resolve, so a card this reader cannot see never makes a second answer", async () => {
  const path = root + "/reviewer.md";
  const notes = { [path]: position("bot", '"[[bots/ada/forge/about]]"'), "bots/ada/forge/about.md": "---\nbot: Forge\nmail_name: forge-mail\n---\n" };
  const read = async (seats) => {
    const { session, store } = fixture(notes, undefined, seats);
    const files = await organizationFiles({ store, session });
    // An `issues` line holds every grant in the chart, so a bad link is never one.
    assert.deepEqual(files.issues, []);
    const grant = { version: 1, record: { links: [], rules: [], authorizedHumans: {} } };
    assert.equal((await grantsForFiles(grant, files)).authorityStale, false);
    return [files.positions.find((p) => p.id === "reviewer").actor, files.linkIssues ?? []];
  };
  const vacant = ["Position reviewer has an invalid or ambiguous bot card link."];
  assert.deepEqual(await read([{ id: "reviewer", path, actor: "forge-mail" }]), ["forge-mail", []]);
  // The visible card alone reads as forge-mail; the object also holds a hidden one with that mail name.
  assert.deepEqual(await read([{ id: "reviewer", path, actor: null }]), [null, vacant]);
  assert.deepEqual(await read(null), [null, vacant], "no object to ask");
});

test("omits invalid positions, duplicate IDs and reporting cycles", async () => {
  const { session, store } = fixture({
    [root + "/copy.md"]: position("human", "reader", "id: lead\n"),
    [root + "/a.md"]: position("bot", "a-bot", "reports_to: b\n"),
    [root + "/b.md"]: position("bot", "b-bot", "reports_to: a\n"),
    [root + "/invalid.md"]: position("other", "unknown"),
    [root + "/invalid-actor.md"]: position("human", "[one, two]"),
  }, ["context:read", "context:write"]);
  const { positions, issues, canCreate } = await organizationFiles({ store, session });
  assert.deepEqual(positions.map(({ id, parent }) => [id, parent]), [["reviewer", null]]);
  assert.deepEqual(issues, [
    "A position note has invalid properties.",
    "Position notes use duplicate IDs.",
    "Position notes contain a reporting cycle.",
  ]);
  assert.equal(canCreate, true);
  assert.equal(positions[0].noteWritable, true);
});

test("a position is a folder whose about.md is its note; a flat note still reads, and loses to its folder", async () => {
  const { session, store, opened } = fixture({
    // Moved: the folder wins and the flat copy left behind is not opened, nor counted as a duplicate.
    [root + "/reviewer/about.md"]: position("bot", "review-bot", "reports_to: lead\ntitle: Reviewer\n"),
    // Its memory is not a position.
    [root + "/reviewer/lessons/rollback.md"]: position("bot", "someone-else"),
    [root + "/reviewer/MEMORY.md"]: "# index\n",
    [root + "/planner/about.md"]: position("bot", "plan-bot", "reports_to: reviewer\n"),
  });
  const result = await organizationFiles({ store, session });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.positions.map(({ id, path, parent }) => [id, path, parent]), [
    ["lead", root + "/lead.md", null],
    ["planner", root + "/planner/about.md", "reviewer"],
    ["reviewer", root + "/reviewer/about.md", "lead"],
  ]);
  assert.equal(result.positions.find((p) => p.id === "reviewer").title, "Reviewer");
  assert.ok(!opened.includes(root + "/reviewer.md"));
  assert.ok(!opened.some((path) => path.includes("lessons") || path.endsWith("MEMORY.md")));
});

// @supa, 2026-12-24: each folder was listed whole, every mail and lesson file beside the notes, on every orient.
// Sabotage: drop the narrowing from either `paths` call → the first assertion fails; drop `listVisibleNoteKeys`'
// `canSee` → the hidden note is opened.
test("asks the tree only for the notes it reads, and still judges every key it is handed", async () => {
  // A tree that does not narrow (the control plane's) hands everything under the folder: mail, lessons, a hidden note.
  const { session, store, opened, asked } = fixture({
    [root + "/lead/lessons/one.md"]: "# Lesson\n",
    "areas/product/mail/thread.md": "# Mail\n",
  });
  const result = await organizationFiles({ store, session });
  assert.deepEqual(asked, [{ folder: root, depth: 1 }, { folder: "areas", only: "abouts" }]);
  assert.deepEqual(result.positions.map((each) => each.id), ["lead", "reviewer"]);
  assert.ok(!opened.some((path) => path.includes("hidden") || path.includes("lessons") || path.includes("/mail/")));
});

// @supa, 2026-12-24: an orient's chart opened about a hundred notes one at a time for front matter the workspace's
// object already keeps. Sabotage: ask the facts without `markdownReads` → the second case fails (a client would be
// handed the facts' etag); drop the fallback → the notes the facts do not answer for are lost from the chart.
test("the gateway's own chart reads front matter in one ask of the object, and opens only what that does not answer", async () => {
  const extra = { [root + "/orphan.md"]: position("bot", "orphan-bot", "reports_to: lead\n"), [root + "/sealed.md"]: position("human", "sealed-actor") };
  const withFacts = () => {
    const made = fixture(extra);
    const files = { ...extra };
    made.asked = [];
    made.store.objectFacts = async ({ ask, paths }) => {
      made.asked.push({ ask, paths: [...paths].sort() });
      return {
        served: true,
        props: paths
          // The object answers for what it holds: not the orphan (its facts are not read yet), and the sealed one as sealed.
          .filter((path) => !path.endsWith("/orphan.md"))
          .map((path) => (path.endsWith("/sealed.md") ? { path, version: "f1", sealed: true, props: null } : { path, version: "f1", sealed: false, props: JSON.stringify({ properties: noteProperties(texts[path]) }) })),
      };
    };
    return made;
  };
  const texts = {
    [root + "/lead.md"]: position("human", "reader", "title: Team lead\n"),
    [root + "/reviewer.md"]: position("bot", "review-bot", "reports_to: lead\n"),
    "areas/product/about.md": "---\nposition: reviewer\nmetrics: [Cycle time, Quality]\n---",
  };
  const plain = fixture(extra);
  const expected = await organizationFiles({ store: plain.store, session: plain.session, markdownReads: true });

  const facts = withFacts();
  const result = await organizationFiles({ store: facts.store, session: facts.session, markdownReads: true });
  const withoutEtags = (chart) => ({ ...chart, positions: chart.positions.map(({ etag, ...rest }) => rest) });
  assert.deepEqual(withoutEtags(result), withoutEtags(expected));
  assert.deepEqual(result.positions.map(({ id, etag }) => [id, etag]), [["lead", "f1"], ["orphan", "v1"], ["reviewer", "f1"], ["sealed", "v1"]]);
  // One ask per folder, naming only notes this reader may see; only the two the facts did not answer are opened.
  assert.deepEqual(facts.asked, [
    { ask: "props", paths: [root + "/lead.md", root + "/orphan.md", root + "/reviewer.md", root + "/sealed.md"] },
    { ask: "props", paths: ["areas/product/about.md"] },
  ]);
  assert.deepEqual([...facts.opened].sort(), [root + "/orphan.md", root + "/sealed.md"]);

  // A caller that may hand an etag to a client never reads the facts.
  const client = withFacts();
  assert.deepEqual(await organizationFiles({ store: client.store, session: client.session }), await organizationFiles({ store: plain.store, session: plain.session }));
  assert.deepEqual(client.asked, []);

  // The object failing the ask: every note is opened, as before.
  const down = withFacts();
  down.store.objectFacts = async () => { throw new Error("busy"); };
  assert.deepEqual(await organizationFiles({ store: down.store, session: down.session, markdownReads: true }), expected);
});

// SUPA-476: the Organization page opened every area's page to draw the chart. Sabotage, confirmed: `seen` made always true
// → the hidden area shows; `tables` ignored in `organizationFiles` → a vote's reading stops opening the pages.
test("a call that only shows the chart takes the areas from the object's table, judged again here", async () => {
  const extra = { "areas/sealed/about.md": "---\nposition: reviewer\nmetrics: Backlog\n---" };
  const plain = fixture(extra);
  const expected = await organizationFiles({ store: plain.store, session: plain.session });
  assert.deepEqual(expected.positions.find(({ id }) => id === "reviewer").areas, ["product", "sealed"]);
  const table = {
    served: true,
    areasRoot: "areas",
    areas: [
      { area: "product", path: "areas/product/about.md", position: "reviewer", metrics: ["Cycle time", "Quality"] },
      { area: "hidden", path: "areas/hidden/about.md", position: "reviewer", metrics: ["Hidden metric"] },
    ],
    unread: ["areas/sealed/about.md"],
  };
  const read = async (answer, options) => {
    const made = fixture(extra);
    const asked = [];
    made.store.objectFacts = async (ask) => (asked.push(ask.ask), ask.ask === "orgAreas" ? answer() : null);
    return { chart: await organizationFiles({ store: made.store, session: made.session, ...options }), asked, opened: made.opened.filter((path) => path.startsWith("areas/")), listed: made.listed };
  };
  const shown = await read(() => table, { tables: true });
  assert.deepEqual(shown.chart, expected);
  assert.deepEqual(new Set(shown.opened), new Set(["areas/sealed/about.md"]), "only the page the table can't answer for is opened");
  assert.deepEqual(shown.listed, [root], "the areas folder is not listed");
  // Not served, or failing: read as before. So is a call that decides by the chart.
  assert.deepEqual((await read(() => null, { tables: true })).chart, expected);
  assert.deepEqual((await read(() => { throw new Error("busy"); }, { tables: true })).chart, expected);
  const deciding = await read(() => table, {});
  assert.deepEqual([deciding.chart, deciding.asked], [expected, []]);
});
