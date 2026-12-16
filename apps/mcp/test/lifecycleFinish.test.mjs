/**
 * Auto-done sync (`projects/lifecycleFinish.js`, `projects/lifecycleFinishStore.js`): once a project's lifecycle.csv
 * has no open step, its front note reads `status: finished` with the day; never archived, never over a Done word,
 * nothing written the second time.
 *
 * ## Sabotage record
 *
 * Counting `parked` as closed in `lifecycleFinished` failed "a parked, blocked, waiting or active step is open".
 * Dropping the `isDoneStatus` check from `finishedNoteText` failed "the note gets status finished and the day, and a
 * Done word is kept" and "a Done status is never overwritten". Dropping the archive check from
 * `projectNotesFor` failed "which note a sheet finishes" and "a project under archive/ is never touched". Leaving the
 * wrapper out of `finishingStore` (returning the store) failed "an agent's rows edit that closes the last step". Dropping
 * the `canSee` check failed "a member's sheet never reaches a project note held back from them".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readDocument } from "@context/collaboration";
import { noteProperties } from "../src/lists/properties.js";
import { finishedDay, finishedNoteText, isDoneStatus, lifecycleFinished, projectNotesFor } from "../src/projects/lifecycleFinish.js";
import { finishProjectFor, finishingStore } from "../src/projects/lifecycleFinishStore.js";
import { toolWriteSheetRows } from "../src/tools/notes/sheetRows.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const HEAD = "id,step,type,owner,approvers,state,by,at,link,approved,note";
const sheet = (...states) => [HEAD, ...states.map((state, index) => `s${index + 1},Step ${index + 1},blocking,Ana,,${state},,,,,`), ""].join("\n");
const NOW = () => new Date("2026-12-09T21:30:00Z");

test("a lifecycle is finished when every step is done or skipped, and only then", () => {
  assert.equal(lifecycleFinished(sheet("done", "skipped", "DONE")), true);
  for (const open of ["parked", "blocked", "waiting", "active", ""]) {
    assert.equal(lifecycleFinished(sheet("done", open)), false, `a ${open || "blank"} step is open`);
  }
  assert.equal(lifecycleFinished(`${HEAD}\n`), false, "no steps is not finished");
  assert.equal(lifecycleFinished("id,step\ns1,Brief\n"), false, "no state column is not finished");
  assert.equal(lifecycleFinished(null), false);
  // A row with no id or step is not a step (as the app reads it).
  assert.equal(lifecycleFinished(`${sheet("done")},,blocking,Ana,,active,,,,,\n`), true);
});

test("the note gets status finished and the day, and a Done word is kept", () => {
  const day = finishedDay(NOW());
  assert.equal(day, "2026-12-09", "the day in Eastern time");
  assert.equal(finishedDay(new Date("2026-12-10T03:00:00Z")), "2026-12-09", "10 PM ET is still the 9th");
  const after = finishedNoteText("---\nid: SUPA-9\nstatus: in progress\npriority: P1\n---\n# A\n\nBody.\n", day);
  assert.equal(after, "---\nid: SUPA-9\nstatus: finished\npriority: P1\nfinished: 2026-12-09\n---\n# A\n\nBody.\n");
  assert.equal(finishedNoteText("# No front matter\n", day), "---\nstatus: finished\nfinished: 2026-12-09\n---\n\n# No front matter\n");
  for (const word of ["finished", "Done", "shipped", "complete", "cancelled", "live"]) {
    assert.equal(isDoneStatus(word), true, word);
    assert.equal(finishedNoteText(`---\nstatus: ${word}\n---\n`, day), null, `a status already in the Done group is kept: ${word}`);
  }
  assert.equal(finishedNoteText("---\nstatus: [unclosed\n", day), null, "a front matter it cannot read is not guessed at");
});

test("which note a sheet finishes", () => {
  assert.deepEqual(projectNotesFor("projects/alpha/lifecycle.csv"), ["projects/alpha/about.md", "projects/alpha/overview.md", "projects/alpha/index.md", "projects/alpha/README.md"]);
  assert.deepEqual(projectNotesFor("projects/backlog/beta/lifecycle.csv")?.[0], "projects/backlog/beta/about.md");
  assert.deepEqual(projectNotesFor("projects/gamma.lifecycle.csv"), ["projects/gamma.md"]);
  assert.equal(projectNotesFor("projects/lifecycle.csv"), null, "the folder's template is no project's");
  assert.equal(projectNotesFor("archive/projects/alpha/lifecycle.csv"), null, "never under archive/");
  assert.equal(projectNotesFor("projects/_templates/lifecycle.csv"), null, "never a _ folder");
  assert.equal(projectNotesFor("notes/lifecycle.csv"), null, "outside a projects folder");
});

/** A store the editing engine runs on: conditional puts, deletes and listing over a map. */
function collabStore(files = {}) {
  const objects = new Map();
  let sequence = 0;
  const store = {
    actor: { workspaceId: "ws_one", name: "@ana", role: "owner" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    puts: [],
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, body: object.text, size: object.text.length } : null;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, size: object.text.length } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.absent && current) return null;
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      store.puts.push(key);
      return { etag };
    },
    async delete(key) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: objects.get(key).etag })), truncated: false };
    },
  };
  for (const [path, text] of Object.entries(files)) objects.set(path, { etag: `e${++sequence}`, text });
  return store;
}

const ABOUT = "---\nid: SUPA-7\nstatus: in progress\n---\n# Alpha\n";
const text = async (store, path) => (await (await store.get(path)).text());
const statusOf = async (store, path) => noteProperties((await readDocument(store, path)).text);

test("an agent's rows edit that closes the last step marks the project finished, once", async () => {
  const store = collabStore({ "projects/alpha/about.md": ABOUT, "projects/alpha/lifecycle.csv": sheet("done", "active") });
  const writing = finishingStore(store);
  const closed = await toolWriteSheetRows(writing, "private", [], undefined, { path: "projects/alpha/lifecycle.csv", rows: { update: { match: { id: "s2" }, set: { state: "done" } } } });
  assert.ok(!closed.isError, JSON.stringify(closed));
  const props = await statusOf(store, "projects/alpha/about.md");
  assert.equal(props.status, "finished");
  assert.match(String(props.finished), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(props.id, "SUPA-7", "every other line is kept");

  // A second completion (the same sheet saved again) writes nothing to the note.
  const before = (await store.get("projects/alpha/about.md")).etag;
  const again = await toolWriteSheetRows(writing, "private", [], undefined, { path: "projects/alpha/lifecycle.csv", rows: { update: { match: { id: "s1" }, set: { by: "Ana" } } } });
  assert.ok(!again.isError, JSON.stringify(again));
  assert.equal((await store.get("projects/alpha/about.md")).etag, before, "a second completion writes nothing");
});

test("a one-note project finishes from its own sheet, and an open step leaves it alone", async () => {
  const store = collabStore({ "projects/gamma.md": "---\nid: SUPA-8\nstatus: active\n---\n# Gamma\n", "projects/gamma.lifecycle.csv": sheet("done", "active") });
  const writing = finishingStore(store);
  const parked = await toolWriteSheetRows(writing, "private", [], undefined, { path: "projects/gamma.lifecycle.csv", rows: { update: { match: { id: "s2" }, set: { state: "parked" } } } });
  assert.ok(!parked.isError, JSON.stringify(parked));
  assert.equal(noteProperties(await text(store, "projects/gamma.md")).status, "active", "a parked step is open");
  const done = await toolWriteSheetRows(writing, "private", [], undefined, { path: "projects/gamma.lifecycle.csv", rows: { update: { match: { id: "s2" }, set: { state: "skipped" } } } });
  assert.ok(!done.isError, JSON.stringify(done));
  assert.equal((await statusOf(store, "projects/gamma.md")).status, "finished");
});

test("a Done status is never overwritten, and a project under archive/ is never touched", async () => {
  const shipped = "---\nid: SUPA-9\nstatus: shipped\nfinished: 2026-11-01\n---\n# Beta\n";
  const store = collabStore({ "projects/beta/about.md": shipped, "archive/projects/old/about.md": ABOUT });
  assert.deepEqual(await finishProjectFor(store, "projects/beta/lifecycle.csv", sheet("done"), { now: NOW }), { kept: "done_already" });
  assert.equal(await text(store, "projects/beta/about.md"), shipped);
  assert.equal(await finishProjectFor(store, "archive/projects/old/lifecycle.csv", sheet("done"), { now: NOW }), null);
  assert.equal(await text(store, "archive/projects/old/about.md"), ABOUT);
  assert.equal(store.puts.length, 0, "nothing written");
});

test("a project whose front note is missing is skipped, and the sheet's save never fails", async () => {
  const store = collabStore({});
  assert.deepEqual(await finishProjectFor(store, "projects/ghost/lifecycle.csv", sheet("done"), { now: NOW }), { kept: "no_note" });
  const broken = { ...collabStore({ "projects/alpha/about.md": ABOUT }), get: async () => { throw new Error("down"); } };
  assert.deepEqual(await finishProjectFor(broken, "projects/alpha/lifecycle.csv", sheet("done"), { now: NOW }), { kept: "error" });
});

test("a member's sheet never reaches a project note held back from them", async () => {
  const files = { "projects/alpha/about.md": ABOUT, "projects/secret/about.md": ABOUT };
  const ruled = () =>
    withPrivacyAuthority(collabStore(files), {
      rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "projects/secret", visibility: "private" }], notes: [] },
    });
  const held = ruled();
  assert.deepEqual(await finishProjectFor(held, "projects/secret/lifecycle.csv", sheet("done"), { scope: "team", now: NOW }), { kept: "no_note" });
  assert.equal(await text(held, "projects/secret/about.md"), ABOUT, "a private note is not written for a team caller");
  const seen = ruled();
  assert.deepEqual(await finishProjectFor(seen, "projects/alpha/lifecycle.csv", sheet("done"), { scope: "team", now: NOW }), { finished: "projects/alpha/about.md" });
  // The owner (private scope) sees both.
  const owner = ruled();
  assert.deepEqual(await finishProjectFor(owner, "projects/secret/lifecycle.csv", sheet("done"), { scope: "private", now: NOW }), { finished: "projects/secret/about.md" });
});
