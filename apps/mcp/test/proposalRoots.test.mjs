/**
 * WHICH NOTES ARE PROJECTS WHEN THE FOLDER JOBS CANNOT BE READ (`src/proposals/gate.js`).
 *
 * An agent's change to a project's rank, owner, status or area waits for a person (#408). Which notes are projects
 * comes from the folder doing the projects job, read through `factJobs` — which answers null when the store serves no
 * facts, the read throws, or the answer is not `served: true`. #408 fails closed for the two usual names
 * (`projects/`, `1-projects/`); every other layout the job answer covers — `2-projects/`, `Active projects/`, a
 * nested `work/projects/` — kept nothing back when that read went quiet.
 *
 * So where the facts cannot say, the folder's own name decides, by the same reading the job is claimed from
 * (`folderJobInfo` `nameSays`: a leading number stripped, the job's few synonyms, and nesting allowed for every job
 * but the archive). The fallback therefore agrees with the facts rather than approximating them.
 *
 * Sabotage record (temporary local edits, reverted; each one fails the named test):
 *   the name fallback dropped (`if (known || true) return roots`)  -> "a folder the job answer would name is held" fails
 *   the fallback widened to every folder                           -> "a note outside any projects folder still lands" fails
 *   `nameSays` read on the last segment instead of the folders     -> both held tests fail (the file name claims nothing)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const BEFORE = "---\nstatus: to do\npriority: 5\n---\n# Menu costing\n\nPrice every dish.\n";
// Any agent's client but a Tex turn's: proposals are on for every one of them since #449 deleted the flag
// (`proposals/gate.js` `proposalsOn`).
const AGENT = { workspaceId: "wA", userId: "uSeyi", clientId: "claude", grantId: "gHermes", clientName: "Claude" };

/**
 * A store whose notes live under `folder`. `jobs` names that folder as the one doing the projects job, as the facts
 * would; left off, `treeFacts` answers `{ served: false }` for `jobs`, which is what `withServedTree` answers and
 * what a failed or unserved read answers in production.
 */
async function world(folder, { jobs = false } = {}) {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: folder.split("/")[0], visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  if (jobs) {
    const served = store.treeFacts;
    Object.defineProperty(store, "treeFacts", {
      configurable: true,
      writable: true,
      value: async (request) =>
        request.ask === "jobs" ? { served: true, jobs: { projects: folder }, roots: [folder.split("/")[0]] } : await served(request),
    });
  }
  store.actor = AGENT;
  return store;
}

const RULE = (folder) => ({ prefix: folder.split("/")[0], vis: "team" });
const write = (store, folder, args) => toolWriteNote(store, "private", [RULE(folder)], new PrivacyOverrides(), args);
const textOf = (result) => result.content.map((part) => part.text).join("\n");
const read = async (store, key) => (await (await store.get(key))?.text()) ?? null;
const etagOf = async (store, key) => (await store.get(key))?.etag;

/** Saves a `status` change on `folder`'s own project note, with the facts answering or not. */
async function saveStatus(folder, options) {
  const store = await world(folder, options);
  const note = `${folder}/menu-costing.md`;
  await store.put(note, BEFORE);
  const result = await write(store, folder, {
    path: note,
    content: BEFORE.replace("status: to do", "status: shipped"),
    expected_etag: await etagOf(store, note),
  });
  return { store, note, result, text: textOf(result) };
}

test("a folder the job answer would name is held, even when that answer cannot be read", async () => {
  for (const folder of ["2-projects", "active-projects", "Project"]) {
    const { store, note, text } = await saveStatus(folder);
    assert.match(text, /proposed, waiting for a person: status shipped/, `${folder}: ${text}`);
    assert.equal(await read(store, note), BEFORE, `${folder}: the note was changed with no person's approval`);
  }
});

test("a nested projects folder is held when the facts cannot say", async () => {
  const { store, note, text } = await saveStatus("work/projects");
  assert.match(text, /proposed, waiting for a person: status shipped/, text);
  assert.equal(await read(store, note), BEFORE, "the note was changed with no person's approval");
});

test("the facts' own answer still decides where they have one", async () => {
  const { store, note, text } = await saveStatus("the-work", { jobs: true });
  assert.match(text, /proposed, waiting for a person: status shipped/, text);
  assert.equal(await read(store, note), BEFORE, "the note was changed with no person's approval");
});

test("a note outside any projects folder still lands when the facts cannot say", async () => {
  const store = await world("areas");
  await store.put("areas/kitchen.md", "---\npriority: 5\n---\n# Kitchen\n");
  const result = await write(store, "areas", {
    path: "areas/kitchen.md",
    content: "---\npriority: 1\n---\n# Kitchen\n",
    expected_etag: await etagOf(store, "areas/kitchen.md"),
  });
  assert.match(textOf(result), /^written: /, textOf(result));
  assert.match(await read(store, "areas/kitchen.md"), /priority: 1/);
});
