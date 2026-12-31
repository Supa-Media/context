// What the gateway asks Projects for by name: a project's own mail, its health sections, which folders are projects', the
// lifecycles its object has not read, and the diagnosis on a folder query. Fake values only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { projectDiagnosis } from "../diagnosisQuery.js";
import { missingFieldsSection, noInboxSection } from "../health.js";
import { projectFolderMail } from "../mail.js";
import { afterAppSave } from "../planningSaves.js";
import { inProjectsFolder } from "../roots.js";
import { unreadLifecycles } from "../unreadLifecycles.js";

test("a project's mail is heard by its owner line, and no bot's card or other folder is a project", () => {
  assert.equal(projectFolderMail.heardBy({ id: "FAKE-7", owner: "Ledger" }), "Ledger");
  assert.equal(projectFolderMail.heardBy({ id: "FAKE-7" }), "", "a project with no owner is still the app's, heard by nobody");
  assert.equal(projectFolderMail.heardBy({ id: "FAKE-7", bot: "ledger", owner: "Ledger" }), undefined);
  assert.equal(projectFolderMail.heardBy({ owner: "Ledger" }), undefined);
});

test("a health section says what it lists, forty lines at most", () => {
  assert.equal(missingFieldsSection([]), null);
  assert.equal(noInboxSection([]), null);
  const projects = missingFieldsSection(Array.from({ length: 42 }, (_, n) => ({ path: `projects/p${n}/about.md`, missing: ["owner", "builder"] })));
  assert.match(projects, /^## Projects missing owner, priority or builder\n/);
  assert.match(projects, /- projects\/p39\/about\.md: no owner, builder\n- \(\+2 more projects\)$/);
  const steps = noInboxSection(Array.from({ length: 41 }, (_, n) => ({ path: `projects/p${n}/lifecycle.csv`, stepName: "Brief", name: "Nobody" })));
  assert.match(steps, /^## Lifecycle steps nobody receives\n/);
  assert.match(steps, /\n- \(\+1 more\)$/);
});

test("a projects folder is one of the usual two, archived or not in any case, or the one doing that job here", async () => {
  let asked = 0;
  const notes = { folderFor: async () => { asked += 1; return "Work/Jobs"; } };
  for (const path of ["projects/a/lifecycle.csv", "Archive/Projects/a/b/lifecycle.csv", "1-projects/lifecycle.csv"]) assert.equal(await inProjectsFolder(notes, path), true, path);
  assert.equal(asked, 0, "the usual folders ask nothing");
  assert.equal(await inProjectsFolder(notes, "work/jobs/a/lifecycle.csv"), true);
  assert.equal(await inProjectsFolder(notes, "notes/lifecycle.csv"), false);
});

test("a lifecycle is handed over with the version it was read at", async () => {
  const taken = [];
  const bots = { lifecycleStale: async () => ["a"], lifecycleSaved: async (...given) => taken.push(given) };
  await unreadLifecycles(bots).handOver("a", "id\n", { etag: "e1", sealed: false });
  assert.deepEqual(taken, [["a", "id\n", { etag: "e1", sealed: false }]]);
  assert.equal(unreadLifecycles({ lifecycleStale: bots.lifecycleStale }), null);
});

test("an app save that can't close the planning step reads nothing and waits for nothing", () => {
  const host = { env: { CONTEXT_PLANNING_CLOSES: "on" }, notes: () => assert.fail("no notes are opened") };
  assert.equal(afterAppSave(host, "projects/a/about.md", "---\npriority: P1\n---\n"), null);
});

test("a diagnosis reads only the approved sheet, open, small and unchanged", async () => {
  const path = "projects/a/about.md";
  const text = "id,step,state\nbrief,Brief,active\n";
  const ask = (sheet, { etag = "e1", approved = [[path, { sheetVisible: true }]], sealed = false, read = async () => sheet } = {}) =>
    projectDiagnosis(() => sealed).projections(read, new Map(approved), [{ path }], [{ path, etag }]);
  const sheet = (over = {}) => ({ etag: "e1", size: text.length, text: async () => text, ...over });
  assert.equal((await ask(sheet())).length, 1);
  assert.equal(await ask(sheet(), { approved: [], read: () => assert.fail("not read") }), null);
  assert.equal(await ask(sheet(), { etag: "" }), null, "a sheet with no version named");
  assert.deepEqual(await ask(sheet(), { sealed: true }), []);
  assert.deepEqual(await ask(sheet({ etag: "e2" })), []);
  assert.deepEqual(await ask(sheet({ size: 512 * 1024 + 1, text: () => assert.fail("not read") })), []);
  assert.deepEqual(await ask(sheet({ text: async () => "x".repeat(512 * 1024 + 1) })), []);
  const long = `id,step,state\n${Array.from({ length: 4000 }, (_, n) => `s${n},A step of a long lifecycle,active`).join("\n")}\n`;
  assert.deepEqual(await ask(sheet({ text: async () => long })), []);
  assert.deepEqual(await ask(null, { read: async () => { throw new Error("no"); } }), []);
});
