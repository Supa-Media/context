import assert from "node:assert/strict";
import { ENABLEMENT_KEY, projectsOnFile } from "./helpers/projectsOn.mjs";
import { test } from "node:test";

import { toolOpenProject } from "../src/projects/actions/create.js";
import { readOpenProject, projectAboutNote, frontMatterValue } from "../src/projects/rules.js";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { orgGuideText, ORG_GUIDE_REVISION } from "../src/orient/orgGuide.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { noteProperties } from "../src/lists/properties.js";
import { withServedTree } from "./servedTree.mjs";

const TEMPLATE = [
  "id:text,step:text,type:text,owner:text,approvers:text,done when:text",
  "brief,Write the brief,blocking,project owner,Ana,every approver approved",
  "live,Live,blocking,project owner,,deployed",
  "",
].join("\n");
const FOLDERS = [{ prefix: "projects", visibility: "team" }];
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));

function memoryStore() {
  const objects = new Map([[ENABLEMENT_KEY, { etag: "on", text: projectsOnFile() }]]);
  let etag = 0;
  let last = 0;
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa", name: "@wren" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    objects,
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, arrayBuffer: async () => new TextEncoder().encode(object.text).buffer } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.absent && current) return null;
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      const next = { etag: 'e' + (++etag), text: typeof value === "string" ? value : new TextDecoder().decode(value) };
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
    async setAccess() {
      return { ok: true, version: 2 };
    },
  });
  const propsOf = (path) => {
    const block = /^---\n([\s\S]*?)\n---/.exec(objects.get(path)?.text ?? "")?.[1] ?? "";
    const properties = {};
    for (const line of block.split("\n")) {
      const match = /^([a-z]+):\s*(.*)$/.exec(line);
      if (match) properties[match[1]] = match[2];
    }
    return properties;
  };
  store.objectFacts = async (request) => {
    if (request.ask === "projectIdNext") {
      last += 1;
      return { served: true, n: last };
    }
    if (request.ask === "props") return { served: true, props: request.paths.filter((path) => objects.has(path)).map((path) => ({ path, props: JSON.stringify({ properties: propsOf(path) }) })) };
    return null;
  };
  objects.set("projects/lifecycle.csv", { etag: "t1", text: TEMPLATE });
  return { store, objects, overrides: new PrivacyOverrides() };
}

const open = (store, overrides, args) => toolOpenProject(store, "private", RULES, overrides, { open_project: args });
const textOf = (result) => result.content.map((part) => part.text).join("\n");

test("open_project writes the front note with its fields, id and lifecycle", async () => {
  const { store, objects, overrides } = memoryStore();
  const result = await open(store, overrides, { slug: "project-tracking-gate", title: "Project tracking gate", priority: "p1", builder: "Wren", goal: "No untracked work." });
  assert.equal(result.isError, undefined, textOf(result));
  const saved = objects.get("projects/project-tracking-gate/about.md")?.text;
  assert.ok(saved, "about.md written");
  const props = noteProperties(saved);
  assert.equal(props.status, "in progress");
  assert.equal(props.priority, "P1");
  assert.equal(props.builder, "Wren");
  assert.match(saved, /^id: SUPA-1$/m);
  assert.match(saved, /# Project tracking gate\n\nNo untracked work\./);
  assert.ok(objects.get("projects/project-tracking-gate/lifecycle.csv"), "lifecycle.csv written beside it");
  const said = textOf(result);
  assert.match(said, /^written: projects\/project-tracking-gate\/about\.md \(etag /);
  assert.match(said, /opened project: projects\/project-tracking-gate\/about\.md \(SUPA-1\)/);
  assert.match(said, /lifecycle: projects\/project-tracking-gate\/lifecycle\.csv written/);
  assert.doesNotMatch(said, /project: no /);
});

test("a builder no mail reaches is not made its holder, and the answer says so", async () => {
  const { store, objects, overrides } = memoryStore();
  store.objectBots = { lifecycleUnreached: async (names) => names.filter((name) => name === "Outside Session") };
  const said = textOf(await open(store, overrides, { slug: "gate", title: "Gate", priority: "P2", builder: "Outside Session" }));
  const note = objects.get("projects/gate/about.md").text;
  assert.match(note, /^builder: Outside Session$/m);
  assert.doesNotMatch(note, /^assignee:/m);
  assert.match(said, /No assignee was set: Outside Session has no mailbox here/);
  assert.doesNotMatch(textOf(await open(store, overrides, { slug: "gate-two", title: "Gate two", priority: "P2", builder: "Wren" })), /No assignee/);
  assert.match(objects.get("projects/gate-two/about.md").text, /^assignee: Wren$/m);
});

test("open_project never overwrites a project already there", async () => {
  const { store, objects, overrides } = memoryStore();
  await open(store, overrides, { slug: "gate", title: "Gate", priority: "P2", builder: "Wren" });
  const before = objects.get("projects/gate/about.md").text;
  const again = await open(store, overrides, { slug: "gate", title: "Something else", priority: "P0", builder: "Other" });
  assert.equal(again.isError, undefined, textOf(again));
  assert.match(textOf(again), /^already exists: projects\/gate\/about\.md \(SUPA-1\)/);
  assert.equal(objects.get("projects/gate/about.md").text, before);
});

test("open_project refuses bad fields and says which", async () => {
  const { store, objects, overrides } = memoryStore();
  for (const [args, pattern] of [
    [{ title: "T", priority: "P1", builder: "B" }, /needs a slug/],
    [{ slug: "Bad Slug!", title: "T", priority: "P1", builder: "B" }, /not a project folder name/],
    [{ slug: "_hidden", title: "T", priority: "P1", builder: "B" }, /not a project folder name/],
    [{ slug: "ok", priority: "P1", builder: "B" }, /needs a title/],
    [{ slug: "ok", title: "T", priority: "P9", builder: "B" }, /priority "P9"/],
    [{ slug: "ok", title: "T", builder: "B" }, /priority is missing/],
    [{ slug: "ok", title: "T", priority: "P1" }, /needs a builder/],
    [{ slug: "ok", title: "T", priority: "P1", builder: "B", colour: "red" }, /does not take colour/],
  ]) {
    const result = await open(store, overrides, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(textOf(result), pattern);
  }
  assert.equal([...objects.keys()].filter((key) => key.endsWith("about.md")).length, 0, "nothing written");
});

test("a slug given as a path is accepted, and values with colons are quoted", () => {
  const read = readOpenProject({ slug: "projects/my-gate/about.md", title: "Gate: part 2", priority: "P3", builder: "Wren", status: "in review", owner: "Nora", area: "engineering" });
  assert.equal(read.fields.slug, "my-gate");
  const note = projectAboutNote(read.fields);
  assert.match(note, /^title: "Gate: part 2"$/m);
  assert.match(note, /^status: in review$/m);
  assert.match(note, /^owner: Nora$/m);
  assert.match(note, /^area: engineering$/m);
  assert.equal(frontMatterValue("@wren"), "@wren");
});

test("write action open_project translates to write_note's open_project", () => {
  assert.ok(ACTIONS.write.open_project, "listed in the action table orient renders");
  const translated = translateV2Params({ name: "write", arguments: { action: "open_project", args: { slug: "gate", title: "Gate", priority: "P1", builder: "Wren" } } });
  assert.equal(translated.error, undefined, JSON.stringify(translated));
  assert.equal(translated.params.name, "write_note");
  assert.equal(translated.params.arguments.path, "projects/gate/about.md");
  assert.deepEqual(translated.params.arguments.open_project, { slug: "gate", title: "Gate", priority: "P1", builder: "Wren" });
});

test("orient's org guide says to open a project and link it from pull requests", () => {
  const chart = { version: 1, seats: [{ id: "pos-3", title: "CTO", holder: "Wren" }], links: [], publishedAt: null };
  const text = orgGuideText(chart, chart.seats);
  assert.match(text, /### Track work in projects/);
  assert.match(text, /action: "open_project"/);
  assert.ok(text.includes('SUPA-NNN'));
  assert.ok(ORG_GUIDE_REVISION > Date.parse("2026-12-16T19:05:00Z"));
});

const request = { slug: "gate", title: "Gate", priority: "P2", builder: "Wren" };

test("project slugs strip only literal note suffixes and recognize every front note", () => {
  for (const slug of ["readcmd", "readcmd.md", "projects/readcmd/README.md", "projects/readcmd/about.md"]) {
    assert.equal(readOpenProject({ ...request, slug }).fields?.slug, "readcmd", slug);
  }
  assert.ok(readOpenProject({ ...request, slug: "a/md" }).error);
  assert.ok(readOpenProject({ ...request, slug: 99 }).error);
  assert.doesNotMatch(projectAboutNote(readOpenProject({ ...request, status: "on hold" }).fields), /^assignee:/m);
});

test("one batched name check and at most one body read for an existing project, including archived and alternate fronts", async () => {
  for (const path of ["projects", "archive/projects"].flatMap(root =>
    [".md", "/about.md", "/README.md", "/overview.md", "/index.md"].map(end => root + "/gate" + end))) {
    const { store, objects, overrides } = memoryStore();
    objects.set(path, { etag: "prior", text: "---\nid: SUPA-42\n---\n# Earlier" });
    const before = [...objects];
    let lookups = 0, names = 0;
    const reads = [];
    const get = store.get.bind(store);
    store.get = key => { reads.push(key); return get(key); };
    const facts = store.treeFacts;
    store.treeFacts = async request => {
      if (request.ask === "jobs") lookups++;
      if (request.ask === "names") names++;
      return facts(request);
    };
    const result = await open(store, overrides, request);
    assert.ok(textOf(result).startsWith("already exists: " + path + " (SUPA-42)"));
    assert.deepEqual([...objects], before);
    assert.equal(lookups, 0);
    assert.equal(names, 1);
    assert.deepEqual(reads, [path]);
  }
});

test("a competing insert after the duplicate check cannot be overwritten or given a lifecycle", async () => {
  const { store, objects, overrides } = memoryStore();
  const path = "projects/gate/about.md";
  const winner = { etag: "winner", text: "---\nid: SUPA-7\n---\n# Winner" };
  store.objectBots = { lifecycleUnreached: async () => {
    if (!objects.has(path)) objects.set(path, winner);
    return [];
  } };
  const result = await open(store, overrides, request);
  assert.deepEqual(objects.get(path), winner);
  assert.ok(!objects.has("projects/gate/lifecycle.csv"));
  assert.equal(result.isError, true);
  assert.match(textOf(result), /^conflict: the project was created/);
  assert.doesNotMatch(textOf(result), /form block/i);
});

test("a failed duplicate check never creates a project", async () => {
  for (const failed of ["get", "text"]) {
    const { store, objects, overrides } = memoryStore();
    const get = store.get.bind(store);
    objects.set("archive/projects/gate.md", { etag: "prior", text: "# Existing" });
    const fail = () => { throw new Error("unavailable"); };
    store.get = async key => key !== "archive/projects/gate.md" ? get(key) : failed === "get" ? fail() : { text: fail };
    const result = await open(store, overrides, request);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /Nothing was written/);
    assert.ok(!objects.has("projects/gate/about.md"));
  }
});

test("a hidden duplicate is never read for its ID", async () => {
  const { store, objects, overrides } = memoryStore();
  const get = store.get.bind(store);
  objects.set("archive/projects/gate.md", { etag: "prior", text: "# Existing" });
  let opened = false;
  store.get = async key => key === "archive/projects/gate.md" ? {
    text: async () => { opened = true; return "---\nid: SUPA-92\n---"; },
  } : get(key);
  const result = await toolOpenProject(store, "team", RULES, overrides, { open_project: request });
  assert.equal(result.isError, true);
  assert.equal(opened, false);
  assert.doesNotMatch(textOf(result), /archive|SUPA-92/);
  assert.ok(!objects.has("projects/gate/about.md"));
});

test("an unavailable names batch stops creation before reading a body or writing", async () => {
  const { store, objects, overrides } = memoryStore();
  const before = [...objects];
  store.treeFacts = async () => ({ served: false });
  let reads = 0;
  store.get = async () => { reads++; return null; };
  const result = await open(store, overrides, request);
  assert.equal(result.isError, true);
  assert.equal(reads, 0);
  assert.deepEqual([...objects], before);
});
