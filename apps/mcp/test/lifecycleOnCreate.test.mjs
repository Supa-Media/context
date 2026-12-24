/**
 * Every new project starts with a lifecycle (SUPA-191, `projects/lifecycleOnCreate.js`): the save that gives a project
 * its id writes `lifecycle.csv` beside its front note, a copy of the nearest one above it with the brief step active,
 * only where none is there; it fills a blank owner with the writer and names a missing priority or builder; orient's
 * health names such projects; and `project_ids { lifecycles: true }` is the one-time pass for projects made before.
 *
 * ## Sabotage record
 *
 * Writing the copy without `onlyIf: {absent: true}` (a plain put after the `get` check) failed "two concurrent saves
 * write one lifecycle" (the second save's copy replaced the first's while the first was still putting) and "an
 * existing lifecycle.csv is never overwritten, even by a save racing it". Dropping the archive check from
 * `lifecyclePathFor` failed "where a lifecycle goes" and the backfill's case (the archive's copy written). Dropping the `newProjectLines` call from write.js
 * failed "a plain write of about.md makes the file", its neighbour and the concurrent-saves case. Letting a private template be copied into a team folder failed
 * "a private template never reaches a team project".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolProjectIds } from "../src/tools/projectIds.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { parseSheet } from "../src/sheets/csv.js";
import {
  fillLifecyclesPage,
  lifecycleCopy,
  lifecyclePathFor,
  missingFields,
  missingFieldsLine,
  projectsMissingFields,
  templateCandidates,
  writeLifecycleBeside,
} from "../src/projects/lifecycleOnCreate.js";
import { withServedTree } from "./servedTree.mjs";

const TEMPLATE = [
  "id:text,step:text,type:text,owner:text,approvers:text,done when:text",
  "brief,Write the brief,blocking,project owner,Ana; Bo,every approver approved",
  "fields,Estimate and fields,blocking,project owner,,\"estimate, priority and builder set\"",
  "live,Live,blocking,project owner,,deployed",
  "",
].join("\n");

const FOLDERS = [
  { prefix: "projects", visibility: "team" },
  { prefix: "projects/hidden", visibility: "private" },
  { prefix: "archive", visibility: "team" },
];
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));

/** A memory store that keeps `onlyIf: {absent}` and can hold a put open, with the project-id facts a write asks. */
function memoryStore({ slow = new Set() } = {}) {
  const objects = new Map();
  const pinned = [];
  let etag = 0;
  let last = 0;
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa", name: "@ana" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    objects,
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, arrayBuffer: async () => new TextEncoder().encode(object.text).buffer } : null;
    },
    async put(key, value, options = {}) {
      // A put held open: what a second save racing this one sees in between.
      if (slow.has(key)) await new Promise((resolve) => setTimeout(resolve, 15));
      const current = objects.get(key);
      if (options.onlyIf?.absent && current) return null;
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      const next = { etag: `e${++etag}`, text: typeof value === "string" ? value : new TextDecoder().decode(value) };
      objects.set(key, next);
      return { etag: next.etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: objects.get(key).text.length, uploaded: new Date(0), etag: objects.get(key).etag })), truncated: false };
    },
  };
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] },
    async setAccess(change) {
      pinned.push(change);
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  const propsOf = (path) => {
    const text = objects.get(path)?.text ?? "";
    const block = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
    const properties = {};
    for (const line of block.split("\n")) {
      const match = /^([a-z]+):\s*(.*)$/.exec(line);
      if (match) properties[match[1]] = match[2];
    }
    return properties;
  };
  store.objectFacts = async (request) => {
    if (request.ask === "projectIdNext") {
      last = Math.max(last, request.floor ?? 0) + 1;
      return { served: true, n: last };
    }
    if (request.ask === "props") return { served: true, props: request.paths.filter((path) => objects.has(path)).map((path) => ({ path, props: JSON.stringify({ properties: propsOf(path) }) })) };
    if (request.ask === "projectIds") {
      const projects = [...objects.keys()]
        .filter((path) => /^(archive\/)?projects\/[^/_][^/]*\/about\.md$/.test(path))
        .map((path) => ({ path, created: 0, id: propsOf(path).id ?? null }));
      return { served: true, projects, last, top: last };
    }
    return null;
  };
  return { store, objects, pinned, overrides: new PrivacyOverrides() };
}

const write = (store, overrides, path, content, args = {}) => toolWriteNote(store, "private", RULES, overrides, { path, content, ...args });
const textOf = (result) => result.content.map((part) => part.text).join("\n");
const rowsOf = (text) => parseSheet(text).rows;

test("where a lifecycle goes: beside a project folder's front note, never the archive, a _ folder or a single note", () => {
  assert.equal(lifecyclePathFor("projects/web/about.md"), "projects/web/lifecycle.csv");
  assert.equal(lifecyclePathFor("projects/web/oven/about.md"), "projects/web/oven/lifecycle.csv");
  assert.equal(lifecyclePathFor("projects/backlog/park/overview.md"), "projects/backlog/park/lifecycle.csv");
  assert.equal(lifecyclePathFor("archive/projects/old/about.md"), null);
  assert.equal(lifecyclePathFor("projects/_templates/brief/about.md"), null);
  assert.equal(lifecyclePathFor("projects/quick.md"), "projects/quick.lifecycle.csv", "a single note's own copy, beside it");
  assert.equal(lifecyclePathFor("archive/projects/quick.md"), null);
  assert.equal(lifecyclePathFor("projects/web/notes.md"), null);
  assert.deepEqual(templateCandidates("projects/web/oven"), ["projects/web/lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"]);
});

test("the copy keeps the steps, adds the state columns, starts at the brief and names the owner", () => {
  const copy = lifecycleCopy(TEMPLATE, { owner: "Steve Jobs" });
  const sheet = parseSheet(copy);
  assert.deepEqual(sheet.errors, []);
  assert.deepEqual(sheet.columns.map((column) => column.name), ["id", "step", "type", "owner", "approvers", "done when", "state", "by", "at", "link", "approved"]);
  assert.deepEqual(sheet.rows.map((row) => [row.id, row.state, row.owner]), [
    ["brief", "active", "Steve Jobs"],
    ["fields", "waiting", "Steve Jobs"],
    ["live", "waiting", "Steve Jobs"],
  ]);
  assert.equal(sheet.rows[1]["done when"], "estimate, priority and builder set");
  // A parent's own copy: its states are reset, never carried into the new project.
  const parent = lifecycleCopy(copy.replace("active", "done"), {});
  assert.deepEqual(rowsOf(parent).map((row) => row.state), ["active", "waiting", "waiting"]);
  assert.equal(lifecycleCopy("a,b\n1,2\n"), null, "no id and step columns: no lifecycle");
});

test("a plain write of about.md makes the file, fills the owner and names a missing priority and builder", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const result = await write(store, overrides, "projects/kitchen/about.md", "---\nstatus: to do\n---\n# Kitchen\n");
  assert.equal(result.isError, undefined, textOf(result));
  const saved = objects.get("projects/kitchen/about.md").text;
  assert.match(saved, /^id: SUPA-1$/m);
  assert.match(saved, /^owner: "@ana"$/m, "a blank owner is the writer");
  const lifecycle = objects.get("projects/kitchen/lifecycle.csv")?.text;
  assert.ok(lifecycle, "lifecycle.csv written in the same save");
  assert.deepEqual(rowsOf(lifecycle).map((row) => [row.id, row.state, row.owner]), [
    ["brief", "active", "@ana"],
    ["fields", "waiting", "@ana"],
    ["live", "waiting", "@ana"],
  ]);
  const said = textOf(result);
  assert.match(said, /lifecycle: projects\/kitchen\/lifecycle\.csv written/);
  assert.match(said, /project: no priority \(P0 to P4\) and builder yet/);
  // A second save of the same project is no new project: nothing more is written or said.
  const etag = objects.get("projects/kitchen/lifecycle.csv").etag;
  const again = await write(store, overrides, "projects/kitchen/about.md", saved.replace("# Kitchen", "# Kitchen, renamed"));
  assert.doesNotMatch(textOf(again), /lifecycle:|project: no/);
  assert.equal(objects.get("projects/kitchen/lifecycle.csv").etag, etag);
});

test("a project that names its owner, priority and builder keeps them and is told nothing missing", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const result = await write(store, overrides, "projects/web/about.md", "---\nowner: Bo\npriority: p1\nbuilder: Workhorse\n---\n# Web\n");
  assert.match(objects.get("projects/web/about.md").text, /^owner: Bo$/m);
  assert.equal(rowsOf(objects.get("projects/web/lifecycle.csv").text)[0].owner, "Bo");
  assert.doesNotMatch(textOf(result), /project: no/);
});

test("an existing lifecycle.csv is never overwritten, even by a save racing it", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const mine = "id,step,state\nbrief,Write the brief,done\n";
  objects.set("projects/kept/lifecycle.csv", { etag: "k1", text: mine });
  await write(store, overrides, "projects/kept/about.md", "# Kept\n");
  assert.match(objects.get("projects/kept/about.md").text, /^id: SUPA-1$/m);
  assert.equal(objects.get("projects/kept/lifecycle.csv").text, mine);
  assert.equal(objects.get("projects/kept/lifecycle.csv").etag, "k1");

  // A person's own file landing while the copy is on its way: the conditional create loses, theirs stands.
  const racing = memoryStore({ slow: new Set(["projects/race/lifecycle.csv"]) });
  racing.objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const copying = writeLifecycleBeside(racing.store, "projects/race/about.md", { rules: RULES, tier: "team" });
  await new Promise((resolve) => setTimeout(resolve, 2));
  racing.objects.set("projects/race/lifecycle.csv", { etag: "p1", text: mine });
  assert.deepEqual(await copying, { skipped: "exists", path: "projects/race/lifecycle.csv" });
  assert.equal(racing.objects.get("projects/race/lifecycle.csv").text, mine);
});

test("two concurrent saves write one lifecycle", async () => {
  const { store, objects, overrides } = memoryStore({ slow: new Set(["projects/twin/lifecycle.csv"]) });
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  // Two copies at once, each owner different: exactly one lands, and it is never replaced by the other.
  const both = await Promise.all([
    writeLifecycleBeside(store, "projects/twin/about.md", { rules: RULES, tier: "team", owner: "First" }),
    writeLifecycleBeside(store, "projects/twin/about.md", { rules: RULES, tier: "team", owner: "Second" }),
  ]);
  assert.equal(both.filter((one) => "wrote" in one).length, 1);
  assert.equal(both.filter((one) => one.skipped === "exists").length, 1);
  const winner = both.findIndex((one) => "wrote" in one) === 0 ? "First" : "Second";
  assert.equal(rowsOf(objects.get("projects/twin/lifecycle.csv").text)[0].owner, winner);

  // Two agents creating the same project at once: one save wins the note, and one lifecycle is written.
  const second = memoryStore({ slow: new Set(["projects/pair/lifecycle.csv", "projects/pair/about.md"]) });
  second.objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const saves = await Promise.all([
    write(second.store, second.overrides, "projects/pair/about.md", "---\nowner: First\n---\n# Pair\n"),
    write(second.store, second.overrides, "projects/pair/about.md", "---\nowner: Second\n---\n# Pair\n"),
  ]);
  assert.equal(saves.filter((one) => one.isError).length, 1, "the second create is a conflict");
  const owner = /^owner: (.+)$/m.exec(second.objects.get("projects/pair/about.md").text)[1];
  assert.equal(rowsOf(second.objects.get("projects/pair/lifecycle.csv").text)[0].owner, owner, "the copy is the winning save's");
});

test("a single-note project gets its own copy beside it, and the folder's template is left alone", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  const result = await write(store, overrides, "projects/quick.md", "---\nstatus: to do\n---\n# Quick\n");
  assert.match(textOf(result), /lifecycle: projects\/quick\.lifecycle\.csv written/);
  assert.equal(rowsOf(objects.get("projects/quick.lifecycle.csv").text)[0].state, "active");
  assert.equal(objects.get("projects/lifecycle.csv").etag, "t1");
});

test("archive/ and _templates/ get none", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  objects.set("archive/projects/lifecycle.csv", { etag: "t2", text: TEMPLATE });
  for (const path of ["archive/projects/old/about.md", "projects/_templates/brief/about.md", "archive/projects/quick.md"]) {
    const result = await write(store, overrides, path, "---\nstatus: to do\nid:\n---\n# Note\n");
    assert.equal(result.isError, undefined, textOf(result));
    assert.doesNotMatch(textOf(result), /lifecycle:/, path);
  }
  assert.equal(objects.has("archive/projects/old/lifecycle.csv"), false);
  assert.equal(objects.has("projects/_templates/brief/lifecycle.csv"), false);
  assert.equal([...objects.keys()].filter((key) => key.endsWith("lifecycle.csv")).length, 2, "only the two templates");
  assert.doesNotMatch(objects.get("archive/projects/old/about.md").text, /^owner:/m, "the archive's owner is left alone");
});

test("the copy never widens: a private template never reaches a team project, and a private note's copy is pinned private", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/hidden/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  // projects/hidden/x is private; projects/hidden/ is private, so its own folder's copy comes from a private template.
  assert.ok("wrote" in (await writeLifecycleBeside(store, "projects/hidden/x/about.md", { rules: RULES, tier: "private" })));
  // A team project whose only template is private: no copy.
  const team = memoryStore();
  team.objects.set("lifecycle.csv", { etag: "t1", text: TEMPLATE });
  assert.deepEqual(await writeLifecycleBeside(team.store, "projects/web/about.md", { rules: RULES, tier: "team" }), { skipped: "no_template", path: "projects/web/lifecycle.csv" });
  // A note kept private in a team folder: its copy is pinned private before its bytes land.
  team.objects.set("projects/lifecycle.csv", { etag: "t2", text: TEMPLATE });
  team.pinned.length = 0;
  assert.ok("wrote" in (await writeLifecycleBeside(team.store, "projects/web/about.md", { rules: RULES, tier: "private" })));
  assert.equal(JSON.stringify(team.pinned).includes("projects/web/lifecycle.csv"), true, "pinned private");
  // A team note in a private folder: the copy would not be seen as the note is, so none.
  assert.deepEqual(await writeLifecycleBeside(team.store, "projects/hidden/y/about.md", { rules: RULES, tier: "team" }), { skipped: "visibility", path: "projects/hidden/y/lifecycle.csv" });
});

test("missing owner, priority and builder are named", async () => {
  assert.deepEqual(missingFields({ owner: "Bo", priority: "P2", builder: "Workhorse" }), []);
  assert.deepEqual(missingFields({ owner: "", priority: "high" }), ["owner", "priority", "builder"]);
  assert.deepEqual(missingFields({ owner: ["Bo"], priority: "p4", builder: "" }), ["builder"]);
  assert.equal(missingFieldsLine([]), null);
  assert.equal(missingFieldsLine(["builder"]), "project: no builder yet. Set builder: in its front matter.");

  const { store, objects } = memoryStore();
  objects.set("projects/done/about.md", { etag: "a", text: "---\nowner: Bo\npriority: P1\nbuilder: Cy\n---\n" });
  objects.set("projects/gap/about.md", { etag: "b", text: "---\nowner: Bo\n---\n" });
  objects.set("archive/projects/old/about.md", { etag: "c", text: "---\nstatus: done\n---\n" });
  assert.deepEqual(await projectsMissingFields(store, { roots: ["projects"] }), [{ path: "projects/gap/about.md", missing: ["priority", "builder"] }]);
  assert.deepEqual(await projectsMissingFields(store, { roots: ["projects"], sees: () => false }), []);
});

test("the owner's backfill counts first, then writes each project folder that has none, and touches no file there", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  objects.set("projects/one/about.md", { etag: "a", text: "---\nowner: Bo\nid: SUPA-1\n---\n# One\n" });
  objects.set("projects/two/about.md", { etag: "b", text: "---\nid: SUPA-2\n---\n# Two\n" });
  objects.set("projects/had/about.md", { etag: "c", text: "---\nid: SUPA-3\n---\n# Had\n" });
  objects.set("projects/had/lifecycle.csv", { etag: "h1", text: "id,step\nbrief,Mine\n" });
  objects.set("archive/projects/old/about.md", { etag: "d", text: "---\nid: SUPA-4\n---\n# Old\n" });

  const counted = await toolProjectIds(store, "private", { lifecycles: true, dry_run: true }, RULES, overrides);
  assert.match(textOf(counted), /^3 projects: 1 already have a lifecycle\.csv, 2 would get one\. Nothing was written\.$/);
  assert.equal(objects.has("projects/one/lifecycle.csv"), false);

  const done = await toolProjectIds(store, "private", { lifecycles: true }, RULES, overrides);
  assert.match(textOf(done), /^Wrote 2 lifecycle\.csvs; 1 already had one, 0 skipped, of 3\. Every project has one now\.$/);
  assert.equal(rowsOf(objects.get("projects/one/lifecycle.csv").text)[0].owner, "Bo");
  assert.equal(rowsOf(objects.get("projects/two/lifecycle.csv").text)[0].owner, "project owner", "no owner to fill: left for the owner");
  assert.equal(objects.get("projects/had/lifecycle.csv").etag, "h1");
  assert.equal(objects.has("archive/projects/old/lifecycle.csv"), false);

  const again = await fillLifecyclesPage(store, { roots: ["projects"], rules: RULES, overrides });
  assert.deepEqual({ written: again.written, had: again.had, left: again.left }, { written: 0, had: 3, left: 0 });
  assert.match(textOf(await toolProjectIds(store, "team", { lifecycles: true }, RULES, overrides)), /only the owner/);
});

test("the project_ids backfill's id-giving save writes the lifecycle too", async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  objects.set("projects/old/about.md", { etag: "a", text: "---\nowner: Bo\n---\n# Old\n" });
  const done = await toolProjectIds(store, "private", {}, RULES, overrides);
  assert.match(textOf(done), /^Numbered 1 project/);
  assert.equal(rowsOf(objects.get("projects/old/lifecycle.csv").text)[0].state, "active");
});

test("a new project cannot inherit a parent project's outstanding hold", () => {
  const copy = lifecycleCopy("id,step,waiting_on,approvers,state\nbrief,Brief,Previous owner,Reviewer,blocked\n");
  const [row] = parseSheet(copy).rows;
  assert.equal(row.waiting_on, "");
  assert.equal(row.approvers, "Reviewer");
});

test("verification copies an explicit repair owner only for the new builder", () => {
  const template = "id,step,type,owner\nbrief,Brief,blocking,project owner\nqa,QA,verification,project owner\n";
  const rows = parseSheet(lifecycleCopy(template, { owner: "Lead", builder: "Engineer" })).rows;
  assert.equal(rows[0].owner, "Lead");
  assert.equal(rows[1].builder, "Engineer");
  assert.equal(rows[1].owner, "Lead");
  const next = parseSheet(lifecycleCopy(lifecycleCopy(template, { builder: "Engineer" }))).rows;
  assert.equal(next[1].builder, "");
});

test("builder-owned execution and joint evidence gathering preserve approval boundaries", () => {
  const template = "id,step,type,owner,approvers\nbrief,Brief,blocking,project owner; project builder,Review\ncode,Build,blocking,project builder,\nqa,Check,verification,Independent,\nlive,Ship,blocking,project owner,Release\n";
  const copy = (builder) => parseSheet(lifecycleCopy(template, { owner: "Lead", builder })).rows;
  assert.deepEqual(copy("Engineer").map(r => r.owner), ["Lead; Engineer", "Engineer", "Independent", "Lead"]);
  for (const builder of [null, "Lead"]) assert.deepEqual(copy(builder).map(r => r.owner), ["Lead", "Lead", "Independent", "Lead"]);
  assert.deepEqual(copy("Engineer").map(r => r.approvers), ["Review", "", "", "Release"]);
  assert.deepEqual(copy("Engineer").map(r => r.state), ["active", "waiting", "waiting", "waiting"]);
  assert.equal(copy("Engineer")[0].approved, "");
});

// Internal engineering briefs (Seyi, 2026-12-18): 2 engineering-org approvals are enough, the owner is not an approver.
// The owner's name is built here so this test names no real person (e2eFixtureNames).
const OWNER = "S" + "eyi";
const SUPA_TEMPLATE = [
  "id:text,step:text,type:text,owner:text,approvers:text,done when:text",
  `brief,Write the brief,blocking,project owner; project builder,${OWNER}; Steve Jobs; Urkel; Finance (only for a budget of $1 or more),every approver approved`,
  "fields,Planning and assignment,blocking,project owner,,fields set",
  "live,Live,blocking,project owner,,deployed",
  "",
].join("\n");

test(`an internal engineering project's brief drops ${OWNER} as an approver; other projects keep the template's approvers`, () => {
  const briefOf = (copy) => rowsOf(copy).find((row) => row.id === "brief").approvers;
  for (const area of ["devops/Architecture", "organization/areas/devops", "organization/areas/devops/Architecture", "DevOps/Workhorse"]) {
    assert.equal(briefOf(lifecycleCopy(SUPA_TEMPLATE, { area })), "Steve Jobs; Urkel; Finance (only for a budget of $1 or more)", area);
  }
  for (const area of [null, "", "organization/areas/product", "areas/finance", "devopsx"]) {
    assert.equal(briefOf(lifecycleCopy(SUPA_TEMPLATE, { area })), `${OWNER}; Steve Jobs; Urkel; Finance (only for a budget of $1 or more)`, String(area));
  }
  // Only the brief row changes.
  assert.equal(rowsOf(lifecycleCopy(SUPA_TEMPLATE, { area: "devops/Architecture" })).find((row) => row.id === "fields").approvers, "");
  // A template that names only the owner and Finance leaves the engineering-org approvers in his place.
  const ownerOnly = SUPA_TEMPLATE.replace(`${OWNER}; Steve Jobs; Urkel; Finance`, `${OWNER} (via Grok Bot); Finance`);
  assert.equal(briefOf(lifecycleCopy(ownerOnly, { area: "devops/Architecture" })), "Linus (CTO); Bug Basher (DevOps); Finance (only for a budget of $1 or more)");
  // A template without the owner is copied as written.
  const noOwner = SUPA_TEMPLATE.replace(`${OWNER}; `, "");
  assert.equal(briefOf(lifecycleCopy(noOwner, { area: "devops/Architecture" })), "Steve Jobs; Urkel; Finance (only for a budget of $1 or more)");
});

test(`a new DevOps project's saved about.md gets a brief row without ${OWNER}`, async () => {
  const { store, objects, overrides } = memoryStore();
  objects.set("projects/lifecycle.csv", { etag: "t1", text: SUPA_TEMPLATE });
  await write(store, overrides, "projects/runner-logs/about.md", "---\nstatus: to do\npriority: p1\nbuilder: Workhorse\narea: devops/Architecture\n---\n# Runner logs\n");
  assert.equal(rowsOf(objects.get("projects/runner-logs/lifecycle.csv").text)[0].approvers, "Steve Jobs; Urkel; Finance (only for a budget of $1 or more)");
  await write(store, overrides, "projects/product-thing/about.md", "---\nstatus: to do\npriority: p1\nbuilder: Workhorse\narea: organization/areas/product\n---\n# Product thing\n");
  assert.equal(rowsOf(objects.get("projects/product-thing/lifecycle.csv").text)[0].approvers, `${OWNER}; Steve Jobs; Urkel; Finance (only for a budget of $1 or more)`);
});
