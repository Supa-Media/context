/**
 * `move_folder` in a keyed workspace (`tools/moves/keyedFolder.js`): the folder
 * moves as rows in the control plane, every nested folder and note kept as
 * itself, never copied or flattened by path; a dry run answers from the tree;
 * and the move writes no note: the links to and inside the moved notes follow
 * behind it, queued by the control plane (`apps/convex/functions/linkRepairs.ts`).
 *
 * Sabotage, each run as a temporary local edit and reverted, and each failing here:
 *  - put the old keyed refusal back in `toolMoveFolder`: every case here is refused;
 *  - let a keyed real move fall through to the move in one go: the declined case writes bytes;
 *  - drop the hidden-note check from the dry run: the preflight says ok to a move the control plane refuses;
 *  - put `rewriteRowedLinks` back in the keyed answers: the link cases see notes written by the move.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toolMoveFolder } from "../src/tools/moves/folder.js";
import { toolMoveNote } from "../src/tools/moves/note.js";
import { KEYED_PATH_REFUSAL } from "../src/store/idLayout.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { withServedTree } from "./servedTree.mjs";

/** A bucket fake that is also the tree: its keys are the notes' names, as the id layer routes them. */
function workspace(files) {
  const objects = new Map(Object.entries(files).map(([key, body]) => [key, { body, etag: `v-${key}` }]));
  const writes = [];
  let counter = 0;
  const store = {
    keyedLayout: true,
    // Without conditional delete a rewrite writes a note's text, with no collaboration document to open.
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
    async keyedWorkspace() {
      return true;
    },
    async head(key) {
      const value = objects.get(key);
      return value ? { etag: value.etag, size: value.body.length } : null;
    },
    async exists(key) {
      return objects.has(key);
    },
    async get(key) {
      const value = objects.get(key);
      if (!value) return null;
      return {
        etag: value.etag,
        httpMetadata: {},
        text: async () => value.body,
        arrayBuffer: async () => new TextEncoder().encode(value.body).buffer,
      };
    },
    async put(key, body, options = {}) {
      writes.push(["put", key]);
      if (options.onlyIf?.absent && objects.has(key)) return null;
      const text = typeof body === "string" ? body : new TextDecoder().decode(body);
      const etag = `e${++counter}`;
      objects.set(key, { body: text, etag });
      return { etag };
    },
    async delete(key) {
      writes.push(["delete", key]);
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key, etag: objects.get(key).etag, size: 1 })), truncated: false };
    },
  };
  return { store: withServedTree(store), objects, writes };
}

/** The writes that touch note bytes: not the activity record. */
const noteWrites = (writes) => writes.filter(([, key]) => !key.startsWith(".context/") && key !== "activity.md");

/**
 * A control plane that moves the rows as `rowMoveStart.ts` does: each name under the folder renamed,
 * the same bytes (the same id) at the new name, and the moved files named in the answer.
 */
function rowMovingControlPlane(made) {
  const asked = [];
  made.store.startQueuedMove = async (from, to, expectedEtag) => {
    asked.push({ from, to, expectedEtag });
    const moved = [];
    for (const key of [...made.objects.keys()].sort()) {
      if (key !== from && !key.startsWith(`${from}/`)) continue;
      const next = `${to}${key.slice(from.length)}`;
      made.objects.set(next, made.objects.get(key));
      made.objects.delete(key);
      moved.push({ from: key, to: next });
    }
    return { queued: true, count: moved.length, rowed: true, moved };
  };
  return asked;
}

const PROJECT = {
  "1-projects/context-ci-cd/index.md": "# CI/CD\n\nSee [the first run](runs/2026-10-01.md) and [[speed-plan]].\n",
  "1-projects/context-ci-cd/runs/2026-10-01.md": "# Run\n\nBack to [the project](../index.md); house rules in [rules](../../../4-resources/rules.md).\n",
  "1-projects/context-ci-cd/decisions/speed-plan.md": "# Speed plan\n",
  "1-projects/context-ci-cd/decisions/caching/cache.md": "# Cache\n",
  "4-resources/rules.md": "# Rules\n",
  "2-areas/status.md": "# Status\n\nCI work: [CI/CD](../1-projects/context-ci-cd/index.md).\n",
};

const SOURCE = "1-projects/context-ci-cd";
const ARCHIVED = "5-archive/1-projects/context-ci-cd";

test("a keyed folder moves as rows: every nested folder and note arrives as itself, and no bytes are copied", async () => {
  const made = workspace(PROJECT);
  const asked = rowMovingControlPlane(made);
  const bodies = Object.fromEntries([...made.objects].map(([key, value]) => [key, value.etag]));

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), `${SOURCE}/`, `${ARCHIVED}/`, false);

  assert.equal(answer.isError, undefined, answer.content[0].text);
  assert.match(answer.content[0].text, /moved folder: 1-projects\/context-ci-cd\/ → 5-archive\/1-projects\/context-ci-cd\/ \(4 objects\)/);
  assert.deepEqual(asked, [{ from: SOURCE, to: ARCHIVED, expectedEtag: undefined }]);
  // The shape is kept, nothing is flattened, and nothing is left at the old name.
  for (const key of Object.keys(PROJECT).filter((key) => key.startsWith(`${SOURCE}/`))) {
    const landed = `${ARCHIVED}${key.slice(SOURCE.length)}`;
    assert.ok(made.objects.has(landed), landed);
    assert.ok(!made.objects.has(key), key);
  }
  assert.ok(!made.objects.has("5-archive/cache.md") && !made.objects.has("5-archive/speed-plan.md"));
  // The note that holds no link is the very object it was: the same version, so the same note.
  assert.equal(made.objects.get(`${ARCHIVED}/decisions/caching/cache.md`).etag, bodies[`${SOURCE}/decisions/caching/cache.md`]);
  // No note is written: not a copy of a moved note, and not a link repair either.
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed folder move leaves its links to the control plane, and writes no note for them", async () => {
  const made = workspace(PROJECT);
  rowMovingControlPlane(made);
  const before = made.objects.get("2-areas/status.md").body;

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, false);

  assert.match(answer.content[0].text, /references: updated in the background \(old links forward to the new path meanwhile\)/);
  // The note pointing in is untouched by the move: the control plane's queue rewrites it.
  assert.equal(made.objects.get("2-areas/status.md").body, before);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed note move leaves its links to the control plane too", async () => {
  const made = workspace(PROJECT);
  rowMovingControlPlane(made);

  const answer = await toolMoveNote(made.store, "private", [], new Map(), `${SOURCE}/index.md`, "2-areas/ci-cd.md", undefined);

  assert.match(answer.content[0].text, /moved note: .* → 2-areas\/ci-cd\.md\nreferences: updated in the background/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed dry run lists every note where it will land, from the tree, and moves nothing", async () => {
  const made = workspace(PROJECT);
  const asked = rowMovingControlPlane(made);

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, true);
  const text = answer.content[0].text;

  assert.match(text, /^preflight ok: folder 1-projects\/context-ci-cd\/ → 5-archive\/1-projects\/context-ci-cd\/ \(4 objects: 4 notes in 4 folders\)/);
  assert.match(text, /same note ids, content and sharing, every nested folder kept, nothing copied/);
  // An AI client's move leaves a moved note's own relative links as written (`inbound`, `paths-on-read.md`), so the answer may not promise more.
  assert.match(text, /links to the moved notes are updated; a relative link from one of them to a note outside the folder usually keeps its text and can break/);
  assert.match(text, /- 1-projects\/context-ci-cd\/decisions\/caching\/cache\.md → 5-archive\/1-projects\/context-ci-cd\/decisions\/caching\/cache\.md \[private\]/);
  assert.deepEqual(asked, []);
  assert.deepEqual(noteWrites(made.writes), []);
  assert.ok(made.objects.has(`${SOURCE}/index.md`));
});

test("a keyed dry run refuses a folder holding something the caller cannot see, as the move would, naming nothing", async () => {
  const made = workspace({ ...PROJECT, "1-projects/context-ci-cd/secret/plan.md": "# Hidden\n" });
  rowMovingControlPlane(made);
  const rules = [
    { prefix: "1-projects", vis: "team" },
    { prefix: "2-areas", vis: "team" },
    { prefix: "1-projects/context-ci-cd/secret", vis: "private" },
  ];

  const answer = await toolMoveFolder(made.store, "team", rules, new Map(), SOURCE, "2-areas/context-ci-cd", true);

  assert.equal(answer.isError, true);
  assert.equal(answer.content[0].text, "conflict: That folder cannot move in one step.");
  assert.doesNotMatch(answer.content[0].text, /secret/);
});

test("a keyed dry run of a folder the caller cannot see at all is not found", async () => {
  const made = workspace(PROJECT);
  rowMovingControlPlane(made);
  const rules = [{ prefix: "1-projects/context-ci-cd", vis: "private" }];

  const answer = await toolMoveFolder(made.store, "team", rules, new Map(), SOURCE, "2-areas/context-ci-cd", true);

  assert.equal(answer.content[0].text, "not found");
});

test("a keyed dry run refuses a destination the tree already has", async () => {
  const made = workspace({ ...PROJECT, [`${ARCHIVED}/index.md`]: "# Older copy\n" });
  rowMovingControlPlane(made);

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, true);

  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /^conflict: destination already exists: 5-archive\/1-projects\/context-ci-cd\/index\.md/);
});

test("a keyed move the control plane declines moves nothing the old way", async () => {
  const made = workspace(PROJECT);
  made.store.startQueuedMove = async () => ({ queued: false });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, false);

  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /could not move that folder right now\. Nothing was changed/);
  assert.deepEqual(noteWrites(made.writes), []);
  assert.ok(made.objects.has(`${SOURCE}/index.md`) && !made.objects.has(`${ARCHIVED}/index.md`));
});

test("a keyed move the control plane refuses says why, and moves nothing", async () => {
  const made = workspace(PROJECT);
  made.store.startQueuedMove = async () => ({ queued: false, error: "CONFLICT", message: "That folder cannot move in one step." });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, false);

  assert.equal(answer.content[0].text, "conflict: That folder cannot move in one step.");
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed workspace with no control plane to ask still refuses, dry run included, before anything moves", async () => {
  for (const dryRun of [false, true]) {
    const made = workspace(PROJECT);

    const answer = await toolMoveFolder(made.store, "private", [], new Map(), SOURCE, ARCHIVED, dryRun);

    assert.equal(answer.content[0].text, KEYED_PATH_REFUSAL);
    assert.deepEqual(noteWrites(made.writes), []);
  }
});

// Owner, 2026-10-18: a main folder moves and nests like any folder in a keyed workspace, as the app's menu allows;
// archiving or trashing one stays refused (Dev2, 2026-12-16: `areas/` under `organization/`).
test("a keyed main folder moves under another folder, but never into the Archive", async () => {
  const made = workspace({ "areas/finance/log.md": "# Log\n", "organization/about.md": "# Org\n", "archive/old.md": "# Old\n" });
  const asked = rowMovingControlPlane(made);
  const refused = await toolMoveFolder(made.store, "private", [], new Map(), "areas", "archive/areas", false);
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /built-in folder/);
  assert.equal(asked.length, 0);
  const moved = await toolMoveFolder(made.store, "private", [], new Map(), "areas", "organization/areas", false);
  assert.notEqual(moved.isError, true, moved.content?.[0]?.text);
  assert.deepEqual(asked.map(({ from, to }) => [from, to]), [["areas", "organization/areas"]]);
  assert.ok(made.objects.has("organization/areas/finance/log.md"));
});

test("no move tool promises that a moved note's own relative links are rewritten", () => {
  const tools = new Map(toolDefinitions().map((tool) => [tool.name, tool.description]));
  for (const name of ["move_note", "move_notes", "move_folder", "archive_note"]) {
    const text = tools.get(name);
    assert.doesNotMatch(text, /recomputed/, name);
    assert.match(text, /relative links[^.]* usually keep their text/i, name);
    assert.match(text, /can break[^.]*[.:]/, name);
    assert.match(text, /write them as paths from the workspace root/, name);
  }
});
