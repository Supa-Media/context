import assert from "node:assert/strict";
import { test } from "node:test";

import { organizationFiles } from "../src/projects/organizationFiles.js";
import { sessionFromPayload } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const root = "organization/positions";
const position = (kind, actor, extra = "") => `---\nkind: ${kind}\nactor: ${actor}\n${extra}---\n`;

function fixture(extra = {}, scopes = ["context:read"]) {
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
  const store = withPrivacyAuthority({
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
      accessVersion: 1, etag: "privacy", folders: [root, "areas"].map((prefix) => ({ prefix, visibility: "team" })),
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
