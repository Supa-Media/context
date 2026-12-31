/**
 * Stable project ids in the gateway (`projects/projectIds.js`, `packages/projects/rules/projectPlace.js`, `projects/actions/number.js`;
 * docs/decisions/app-and-console/project-ids.md, asked for by Dev 2026-12-07): the backfill numbers every project with no id, oldest
 * first, writing one `id:` line and nothing else, and logs its count; a save gives a new project its id and keeps an
 * existing one's.
 *
 * ## Sabotage record
 *
 * Letting `projectIdForWrite` keep the writer's text when a rewrite dropped the id failed "a rewrite that drops or
 * changes the id gets the stored one back". Passing no floor to the backfill's counter failed "the backfill numbers
 * above every id already written", "the backfill numbers every project with no id", "only an id line is added" and
 * the tool's answer. Numbering any typed id outside a projects folder (`bringsId` without its label check) failed
 * "another tracker's id outside a projects folder is left as written".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readDocument } from "@context/collaboration";
import { ENABLEMENT_KEY, projectsOnFile } from "./helpers/projectsOn.mjs";
import { boundedStore } from "../src/apps/budget.js";
import { fillProjectIdsPage, projectIdForWrite, stampProjectIdAfterSave } from "../src/projects/projectIds.js";
import { projectIdNumber, projectIdPrefix, projectPlace } from "../src/projects/rules.js";
import { toolProjectIds } from "../src/projects/actions/number.js";

function memoryStore({ projects = [], props = {} } = {}) {
  const objects = new Map();
  let sequence = 0;
  let last = 0;
  const store = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    objects,
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, body: object.text } : null;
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
      return { etag };
    },
    async delete(key) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: objects.get(key).etag })), truncated: false };
    },
    asks: [],
    async objectFacts(request) {
      store.asks.push(request);
      if (request.ask === "projectIdNext") {
        last = Math.max(last, request.floor ?? 0) + 1;
        return { served: true, n: last };
      }
      if (request.ask === "projectIds") return { served: true, projects: projects.map((project) => ({ ...project, id: idOf(objects.get(project.path)?.text) })), last };
      if (request.ask === "props") return { served: true, props: request.paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify({ properties: props[path] }) })) };
      return null;
    },
  };
  return store;
}

const idOf = (text) => /^id: (.+)$/m.exec(text ?? "")?.[1] ?? null;

test("ids: the prefix is the workspace's name in capitals, and a lookup reads the number under any prefix", () => {
  assert.equal(projectIdPrefix("supa"), "SUPA");
  assert.equal(projectIdPrefix("context-lc"), "CONTEXT-LC");
  assert.equal(projectIdPrefix(null), "P");
  assert.equal(projectIdNumber("SUPA-12"), 12);
  assert.equal(projectIdNumber("OLDNAME-12"), 12);
  assert.equal(projectIdNumber("CONTEXT-LC-3"), 3);
  assert.equal(projectIdNumber("SUPA-"), null);
  assert.equal(projectIdNumber("twelve"), null);
});

test("places: folders, sub-projects, single-file projects, backlog and archive; never tasks or templates", () => {
  const roots = ["projects", "1-projects"];
  assert.deepEqual(projectPlace("projects/menu/about.md", roots), { kind: "folder", folder: "projects/menu" });
  assert.deepEqual(projectPlace("1-projects/menu/README.md", roots), { kind: "folder", folder: "1-projects/menu" });
  assert.deepEqual(projectPlace("projects/menu/oven/about.md", roots), { kind: "sub", folder: "projects/menu/oven" });
  assert.deepEqual(projectPlace("projects/quick.md", roots), { kind: "note", folder: "projects/quick.md" });
  assert.deepEqual(projectPlace("projects/backlog/parked.md", roots), { kind: "note", folder: "projects/backlog/parked.md" });
  assert.deepEqual(projectPlace("projects/backlog/plugins/overview.md", roots), { kind: "folder", folder: "projects/backlog/plugins" });
  assert.deepEqual(projectPlace("archive/projects/old/about.md", roots), { kind: "folder", folder: "archive/projects/old" });
  for (const path of ["projects/about.md", "projects/menu/task.md", "projects/_templates/brief.md", "projects/a/b/c/about.md", "projects/backlog/README.md", "areas/x/about.md", "projects/plan.csv"]) {
    assert.equal(projectPlace(path, roots), null, path);
  }
});

const PROJECTS = [
  { path: "archive/projects/old/about.md", created: 1 },
  { path: "projects/quick.md", created: 100 },
  { path: "projects/kitchen/overview.md", created: 200 },
  { path: "projects/menu/about.md", created: 300 },
];

async function seededBackfill() {
  const store = memoryStore({ projects: PROJECTS });
  await store.put("archive/projects/old/about.md", "---\nstatus: done\nowner: \"@ada\"\n---\n\n# Old\n\nBody stays.\n");
  await store.put("projects/quick.md", "---\nstatus: done\n---\n# Quick\n");
  await store.put("projects/kitchen/overview.md", "---\nid: SUPA-7\nstatus: to do\n---\n# Kitchen\n");
  await store.put("projects/menu/about.md", "# Menu\n\nNo front matter yet.\n");
  return store;
}

test("the backfill numbers every project with no id, oldest first, and logs its count", async () => {
  const store = await seededBackfill();
  const logs = [];
  const log = console.log;
  console.log = (line) => logs.push(line);
  let page;
  try {
    page = await fillProjectIdsPage(store);
  } finally {
    console.log = log;
  }
  assert.deepEqual(page, { served: true, total: 4, had: 1, numbered: 3, skipped: 0, left: 0, duplicates: 0, first: "SUPA-8", last: "SUPA-10" });
  const now = async (path) => (await readDocument(store, path)).text;
  assert.equal(idOf(await now("archive/projects/old/about.md")), "SUPA-8");
  assert.equal(idOf(await now("projects/quick.md")), "SUPA-9");
  assert.equal(idOf(await now("projects/menu/about.md")), "SUPA-10");
  assert.equal(idOf(await now("projects/kitchen/overview.md")), "SUPA-7");
  const event = logs.map((line) => JSON.parse(line)).find((entry) => entry.event === "project_ids_backfill");
  assert.deepEqual(event, { event: "project_ids_backfill", workspace: "ws_one", total: 4, had: 1, numbered: 3, skipped: 0, left: 0, duplicates: 0 });
  // A second pass finds nothing to do.
  const again = await fillProjectIdsPage(store);
  assert.equal(again.numbered, 0);
  assert.equal(again.had, 4);
});

test("the backfill numbers above every id already written", async () => {
  const store = await seededBackfill();
  await fillProjectIdsPage(store);
  assert.equal(store.asks.find(ask => ask.ask === "projectIds").purpose, "backfill");
  const nexts = store.asks.filter((ask) => ask.ask === "projectIdNext");
  assert.ok(nexts.length === 3 && nexts.every((ask) => ask.floor === 7));
});

test("only an id line is added: every other line of the note is as it was", async () => {
  const store = await seededBackfill();
  await fillProjectIdsPage(store);
  const old = (await readDocument(store, "archive/projects/old/about.md")).text;
  assert.equal(old, "---\nstatus: done\nowner: \"@ada\"\nid: SUPA-8\n---\n\n# Old\n\nBody stays.\n");
  const menu = (await readDocument(store, "projects/menu/about.md")).text;
  assert.equal(menu, "---\nid: SUPA-10\n---\n\n# Menu\n\nNo front matter yet.\n");
});

test("a dry run counts and writes nothing; duplicates are named", async () => {
  const store = await seededBackfill();
  await store.put("projects/quick.md", "---\nid: OLD-7\nstatus: done\n---\n# Quick, a copy\n");
  const before = new Map([...store.objects].map(([key, value]) => [key, value.text]));
  const page = await fillProjectIdsPage(store, { dryRun: true });
  assert.deepEqual(store.asks.map(ask => [ask.ask, ask.purpose]), [["projectIds", "preview"]]);
  assert.deepEqual(page, { served: true, total: 4, had: 2, numbered: 0, skipped: 0, left: 2, duplicates: 1, first: null, last: null });
  assert.deepEqual(new Map([...store.objects].map(([key, value]) => [key, value.text])), before);
});

test("project_ids is the owner's, and says when the notes are not in the object yet", async () => {
  const store = await seededBackfill();
  const refused = await toolProjectIds(store, "team", {});
  assert.equal(refused.isError, true);
  const counted = await toolProjectIds(store, "private", { dry_run: true });
  assert.match(counted.content[0].text, /^4 projects: 1 already have an id, 3 would be numbered\. Nothing was written\.$/);
  const done = await toolProjectIds(store, "private", {});
  assert.match(done.content[0].text, /^Numbered 3 projects \(SUPA-8 to SUPA-10\); 1 already had an id, 0 skipped, of 4\. Every project has an id now\.$/);
  const unserved = memoryStore();
  unserved.objectFacts = async () => null;
  assert.equal((await toolProjectIds(unserved, "private", {})).isError, true);
});

test("a new project gets the next id on its first save; a task or a loose note gets none", async () => {
  const store = memoryStore();
  const made = await projectIdForWrite(store, "projects/menu/about.md", "---\nstatus: to do\n---\n# Menu\n", null);
  assert.equal(made, "---\nstatus: to do\nid: SUPA-1\n---\n# Menu\n");
  const typed = await projectIdForWrite(store, "projects/copy/about.md", "---\nid: SUPA-1\n---\n# A copy\n", null);
  assert.equal(idOf(typed), "SUPA-2");
  for (const [path, text] of [
    ["projects/menu/task.md", "---\nstatus: to do\n---\n# Task\n"],
    ["projects/loose.md", "# No status\n"],
    ["areas/finance/about.md", "# Area\n"],
  ]) {
    assert.equal(await projectIdForWrite(store, path, text, null), text, path);
  }
});

test("a folder's second front note gets no id when its first holds one", async () => {
  const store = memoryStore({ props: { "projects/menu/about.md": { id: "SUPA-1", status: "to do" } } });
  const text = "# Readme\n";
  assert.equal(await projectIdForWrite(store, "projects/menu/README.md", text, null), text);
});

test("a rewrite that drops or changes the id gets the stored one back", async () => {
  const store = memoryStore();
  const stored = "---\nid: SUPA-4\nstatus: to do\n---\n# Menu\n";
  assert.equal(await projectIdForWrite(store, "projects/menu/about.md", "---\nstatus: done\n---\n# Menu\n", stored), "---\nstatus: done\nid: SUPA-4\n---\n# Menu\n");
  assert.equal(idOf(await projectIdForWrite(store, "projects/menu/about.md", "---\nid: SUPA-99\n---\n# Menu\n", stored)), "SUPA-4");
  assert.equal(store.asks.filter((ask) => ask.ask === "projectIdNext").length, 0);
});

test("an app save of a new project gets its id behind the save, as a merge", async () => {
  const store = memoryStore();
  const text = "---\nstatus: to do\n---\n# Menu\n";
  const put = await store.put("projects/menu/about.md", text);
  assert.equal(await stampProjectIdAfterSave(store, "projects/menu/about.md", { text, etag: put.etag }, null), "stamped");
  assert.equal(idOf((await readDocument(store, "projects/menu/about.md")).text), "SUPA-1");
  // A save that kept the id needs nothing.
  assert.equal(stampProjectIdAfterSave(store, "projects/menu/about.md", { text: "---\nid: SUPA-1\n---\n", etag: "x" }, "---\nid: SUPA-1\n---\n"), null);
});

test("a project's id reads its note asked under any prefix, among the workspace's own; anything else is left as asked", async () => {
  const { projectPathForId } = await import("../src/projects/projectIds.js");
  const store = memoryStore();
  store.objectFacts = async (request) => (request.ask === "projectIdFind" && request.label === "SUPA" ? { served: true, paths: request.n === 12 ? ["projects/menu/about.md"] : [] } : null);
  assert.equal(await projectPathForId(store, "SUPA-12"), "projects/menu/about.md");
  assert.equal(await projectPathForId(store, "OLDNAME-12"), "projects/menu/about.md");
  assert.equal(await projectPathForId(store, "SUPA-13"), null);
  assert.equal(await projectPathForId(store, "projects/menu/about.md"), null);
  assert.equal(await projectPathForId(store, "notes-2026.md"), null);
});

test("an id: line left blank asks for one, wherever the note sits; a copied id is replaced; a bare number is left", async () => {
  const store = memoryStore();
  const asked = await projectIdForWrite(store, "areas/finance/budget.md", "---\nid:\nowner: ada\n---\n# Budget\n", null);
  assert.equal(asked, "---\nid: SUPA-1\nowner: ada\n---\n# Budget\n");
  // Front matter copied from another note brings that note's id: refused, and the next one handed out.
  const copied = await projectIdForWrite(store, "resources/plan.md", "---\nid: SUPA-1\n---\n# Copied\n", null);
  assert.equal(idOf(copied), "SUPA-2");
  // An `id:` that is no project id is somebody else's field.
  const other = "---\nid: 42\n---\n# Order 42\n";
  assert.equal(await projectIdForWrite(store, "resources/row.md", other, null), other);
  // A note that already holds one keeps it.
  const kept = "---\nid: SUPA-2\nstatus: to do\n---\n# Copied\n";
  assert.equal(await projectIdForWrite(store, "resources/plan.md", kept, kept), kept);
});

test("another tracker's id outside a projects folder is left as written; inside one it is numbered", async () => {
  const store = memoryStore();
  // A Linear or Jira import, a ticket template, an agent filing an issue: `id: ENG-42` is theirs.
  const ticket = "---\nid: ENG-42\ntitle: Fix login\n---\n# Fix login\n";
  assert.equal(await projectIdForWrite(store, "inbox/ticket.md", ticket, null), ticket);
  const put = await store.put("inbox/ticket.md", ticket);
  assert.equal(stampProjectIdAfterSave(store, "inbox/ticket.md", { text: ticket, etag: put.etag }, null), null);
  assert.equal(store.asks.filter((asked) => asked.ask === "projectIdNext").length, 0);
  // In a projects folder, any typed id on a new note could be a copied project's: Context numbers it.
  const copied = await projectIdForWrite(store, "projects/login/about.md", "---\nid: ENG-42\nstatus: to do\n---\n# Login\n", null);
  assert.equal(idOf(copied), "SUPA-1");
});

test("ids start with a letter everywhere; a workspace named from a digit gets a P before its label", async () => {
  const { isProjectId } = await import("../src/projects/rules.js");
  assert.equal(isProjectId("SUPA-12"), true);
  assert.equal(isProjectId("2024-7"), false);
  assert.equal(projectIdNumber("2024-7"), null);
  assert.equal(projectIdPrefix("3m"), "P3M");
  assert.equal(isProjectId(`${projectIdPrefix("3m")}-1`), true);
  const { projectPathForId } = await import("../src/projects/projectIds.js");
  const store = memoryStore();
  store.objectFacts = async () => ({ served: true, paths: ["notes/2024.md"] });
  assert.equal(await projectPathForId(store, "2024-7"), null);
});

test("an app save with a blank id: line, outside any projects folder, gets its id behind the save", async () => {
  const store = memoryStore();
  const text = "---\nid:\n---\n# Budget\n";
  const put = await store.put("areas/finance/budget.md", text);
  assert.equal(await stampProjectIdAfterSave(store, "areas/finance/budget.md", { text, etag: put.etag }, null), "stamped");
  assert.equal(idOf((await readDocument(store, "areas/finance/budget.md")).text), "SUPA-1");
  // A note outside projects with no id line asks for nothing.
  assert.equal(stampProjectIdAfterSave(store, "areas/finance/plain.md", { text: "# Plain\n", etag: "x" }, null), null);
});

test("project_ids with a path makes that one note a project, wherever it sits", async () => {
  const store = memoryStore();
  await store.put(ENABLEMENT_KEY, projectsOnFile());
  await store.put("areas/finance/budget.md", "---\nowner: ada\n---\n# Budget\n");
  const made = await toolProjectIds(store, "private", { path: "areas/finance/budget.md" }, [], new Map());
  assert.equal(made.content[0].text, "areas/finance/budget.md is a project now: SUPA-1.");
  assert.equal((await readDocument(store, "areas/finance/budget.md")).text, "---\nowner: ada\nid: SUPA-1\n---\n# Budget\n");
  const again = await toolProjectIds(store, "private", { path: "areas/finance/budget.md" }, [], new Map());
  assert.equal(again.content[0].text, "areas/finance/budget.md is already a project: SUPA-1.");
  assert.equal((await toolProjectIds(store, "private", { path: "areas/finance/missing.md" }, [], new Map())).isError, true);
  assert.equal((await toolProjectIds(store, "team", { path: "areas/finance/budget.md" }, [], new Map())).isError, true);
});

test("a one-note request cannot start a workspace pass or write during a dry run", async () => {
  const path = "projects/menu/about.md";
  for (const flags of [{ dry_run: true }, { lifecycles: true }, { dry_run: true, lifecycles: true }]) {
    const store = await seededBackfill();
    const before = structuredClone(store.objects);
    let reads = 0;
    const get = store.get;
    store.get = key => { reads++; return get(key); };
    const result = await toolProjectIds(store, "private", { path, ...flags }, [], new Map());
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Leave out path/);
    assert.equal(reads, 0);
    assert.deepEqual(store.asks, []);
    assert.deepEqual(store.objects, before);
  }
});

test("lifecycle passes request only the project list, with a read-only preview for dry runs", async () => {
  const store = memoryStore();
  for (const dry_run of [true, false]) {
    const result = await toolProjectIds(store, "private", { lifecycles: true, dry_run }, [], new Map());
    assert.ok(!result.isError);
  }
  assert.deepEqual(store.asks.map(ask => [ask.ask, ask.purpose]), [["projectIds", "preview"], ["projectIds", "list"]]);
});

test("a pass stops before a 33rd counter call, resumes the visible order and rejects a changed order", async () => {
  const projects = Array.from({ length: 35 }, (_, i) => ({ path: "projects/p" + i + "/about.md", created: i }));
  const store = memoryStore({ projects });
  for (const project of projects) await store.put(project.path, "# Note\n");
  const first = await fillProjectIdsPage(store);
  assert.equal(first.numbered, 32);
  assert.equal(first.left, 3);
  assert.equal(store.asks.filter(a => a.ask === "projectIdNext").length, 32);
  assert.match(first.after, /^32\.[0-9a-f]{64}$/);
  projects.reverse();
  assert.equal((await fillProjectIdsPage(store, { after: first.after })).error, "stale_cursor");
  projects.reverse();
  const second = await fillProjectIdsPage(store, { after: first.after });
  assert.equal(second.numbered, 3);
  assert.equal(second.left, 0);
  assert.equal(second.first, "SUPA-33");
});

test("a pass that runs out of the app's operations goes on from there, and calls no project skipped", async () => {
  // The editing engine's own error hides the limit's code in its cause.
  for (let writes = 1, stopped = 0; ; writes += 1) {
    const page = await fillProjectIdsPage(boundedStore(await seededBackfill(), { reads: 512, writes }));
    assert.equal(page.skipped, 0, `${writes} writes`);
    if (page.after) stopped += 1;
    if (page.left > 0) continue;
    assert.ok(stopped > 0, "no pass stopped part way");
    break;
  }
});

test("the deadline starts before discovery and rejected counter calls stop a pass", async () => {
  const store = await seededBackfill();
  let time = 0;
  store.treeFacts = async () => { time += 500; return null; };
  const timed = await fillProjectIdsPage(store, { now: () => time, budgetMs: 10 });
  assert.equal(timed.error, "query_budget_exceeded");
  assert.deepEqual(store.asks, []);
  const facts = store.objectFacts;
  let counters = 0;
  store.objectFacts = async req => {
    if (req.ask !== "projectIdNext") return facts(req);
    counters++;
    return { served: true, error: "query_budget_exceeded" };
  };
  const page = await fillProjectIdsPage(store);
  assert.equal(page.numbered, 0);
  assert.equal(page.left, 3);
  assert.equal(counters, 1);
});

test("a malformed continuation is refused before discovery", async () => {
  const store = await seededBackfill();
  const bad = await toolProjectIds(store, "private", { after: "not a cursor" }, [], new Map());
  assert.ok(bad.isError);
  assert.deepEqual(store.asks, []);
});

test("an exhausted counter refuses a single-note request before committing a blank id", async () => {
  const store = memoryStore();
  const path = "areas/finance/budget.md";
  await store.put(path, "# Budget\n");
  const before = structuredClone(store.objects.get(path));
  store.objectFacts = async () => ({ served: true, error: "query_budget_exceeded" });
  const result = await toolProjectIds(store, "private", { path }, [], new Map());
  assert.equal(result.isError, true);
  assert.deepEqual(store.objects.get(path), before);
});

test("the app numbering merge uses the same budget and cannot bypass a declined object", async () => {
  const store = memoryStore();
  const path = "projects/menu/about.md";
  const text = "---\nstatus: to do\n---\n# Menu\n";
  const put = await store.put(path, text);
  let tagged;
  store.replaceInObject = async (_, options) => {
    tagged = options.maintenanceApp;
    return { served: false };
  };
  assert.equal(await stampProjectIdAfterSave(store, path, { text, etag: put.etag }, null), "skipped");
  assert.equal(tagged, "projects");
  assert.equal((await readDocument(store, path)).text, text);
});

test("a committed ID stays in the receipt if its sheet exceeds the remaining budget", async () => {
  const path = "projects/menu/about.md";
  const store = memoryStore({ projects: [{ path, created: 1 }] });
  await store.put(path, "# Menu\n");
  const get = store.get;
  store.get = async key => key === "projects/lifecycle.csv" ? { size: 5 * 1024 * 1024 } : get(key);
  const result = await toolProjectIds(store, "private", {}, [], new Map());
  assert.match(result.content[0].text, /Numbered 1 project/);
  assert.match(result.content[0].text, /lifecycles/);
});
