// Which notes get a project's id, with a host made of plain functions: no gateway, store or session. The whole path is
// `apps/mcp/test/projectIds.test.mjs`.
import test from "node:test";
import assert from "node:assert/strict";

import { limitReached, projectNumbering } from "../numbering.js";
import { noteProperties } from "../../sdk/properties.js";

const ID = /^([A-Z]+)-(\d+)$/;
const FRONT = ["about.md", "README.md"];
/** A small reading of ids and folders: `projects/<name>/about.md` or `README.md` is a project. */
const numbering = projectNumbering({
  roots: ["projects"],
  projectPlace: (path, roots) => {
    const [root, folder, name, more] = path.split("/");
    return roots.includes(root) && FRONT.includes(name) && more === undefined ? { kind: "folder", folder: `${root}/${folder}` } : null;
  },
  placeIsProject: (place) => place !== null,
  frontNoteCandidates: (folder) => FRONT.map((name) => `${folder}/${name}`),
  frontNoteOf: (paths) => FRONT.map((name) => paths.find((path) => path.endsWith(`/${name}`))).find((path) => path !== undefined),
  projectIdIn: (text) => (ID.test(noteProperties(text).id) ? noteProperties(text).id : null),
  projectIdNumber: (value) => (ID.test(value) ? Number(ID.exec(value)[2]) : null),
  projectIdLabel: (value) => ID.exec(value)?.[1] ?? null,
  asksForProjectId: (properties) => Object.hasOwn(properties, "id") && !properties.id?.length,
  formatProjectId: (label, n) => `${label}-${n}`,
  sealed: (text) => text.startsWith("sealed"),
});

const NOTE = "---\nstatus: to do\n---\n# Menu\n";
const numbered = (id, note = NOTE) => note.replace("status: to do\n", `status: to do\nid: ${id}\n`);
const PATH = "projects/menu/about.md";

function hostWith({ notes = {}, facts = [], last = 0, ...over } = {}) {
  const calls = [];
  const host = {
    label: "SUPA",
    writer: "Ada",
    isOn: async () => true,
    roots: async () => ["projects"],
    noteFacts: async () => facts,
    next: async (floor = 0) => (last = Math.max(last, floor) + 1),
    said: () => {},
    read: async (path) => (notes[path] === undefined ? null : { text: notes[path], etag: `v:${path}` }),
    replace: async (path, etag, text) => {
      calls.push(["replace", path, etag]);
      notes[path] = text;
    },
    newProject: async (path) => calls.push(["newProject", path]),
    numbered: async () => null,
    budget: { live: () => true, read: () => true, consume: () => true },
    ...over,
  };
  return { host, notes, calls };
}

test("a new project gets the next id; a rewrite never loses or changes one", async () => {
  const write = (content, stored, over, path = PATH) => numbering.onWrite({ path, content, stored }, hostWith(over).host);
  assert.equal(await write(NOTE, null), numbered("SUPA-1"));
  assert.equal(await write(NOTE, numbered("SUPA-4")), numbered("SUPA-4"));
  assert.equal(await write(numbered("SUPA-9"), numbered("SUPA-4")), numbered("SUPA-4"));
  assert.equal(await write(NOTE, null, {}, "areas/menu/about.md"), NOTE, "not a project");
  assert.equal(await write("sealed", null), "sealed");
  // A sibling that holds the id, and facts that can't be read, both leave the note alone.
  assert.equal(await write(NOTE, null, { facts: [{ path: "projects/menu/README.md", properties: { id: "SUPA-2" } }] }), NOTE);
  assert.equal(await write(NOTE, null, { noteFacts: async () => null }), NOTE);
});

test("with Projects off nothing new is numbered, and a kept id is still put back", async () => {
  const off = { isOn: async () => false, next: () => assert.fail("a number was taken") };
  assert.equal(await numbering.onWrite({ path: PATH, content: NOTE, stored: null }, hostWith(off).host), NOTE);
  assert.equal(await numbering.onWrite({ path: PATH, content: NOTE, stored: numbered("SUPA-4") }, hostWith(off).host), numbered("SUPA-4"));
});

test("a typed id is replaced in a projects folder or under this label, and another tracker's is left elsewhere", async () => {
  const write = (path, id) => numbering.onWrite({ path, content: numbered(id), stored: null }, hostWith({ last: 6 }).host);
  assert.equal(await write(PATH, "ENG-42"), numbered("SUPA-7"));
  assert.equal(await write("inbox/plan.md", "SUPA-1"), numbered("SUPA-7"));
  assert.equal(await write("inbox/ticket.md", "ENG-42"), numbered("ENG-42"));
});

test("an app save is stamped only on the text it stored, with its owner and then its lifecycle", async () => {
  const needed = numbering.afterSave({ path: PATH, text: NOTE, before: null }, "SUPA");
  const fresh = hostWith({ notes: { [PATH]: NOTE } });
  assert.equal(await numbering.stamp(needed, fresh.host), "stamped");
  assert.deepEqual({ ...noteProperties(fresh.notes[PATH]) }, { status: "to do", id: "SUPA-1", owner: "Ada" });
  assert.deepEqual(fresh.calls, [["replace", PATH, `v:${PATH}`], ["newProject", PATH]]);
  const moved = hostWith({ notes: { [PATH]: `${NOTE}more\n` } });
  assert.equal(await numbering.stamp(needed, moved.host), "superseded");
  assert.deepEqual(moved.calls, []);
  assert.equal(numbering.afterSave({ path: PATH, text: numbered("SUPA-1"), before: numbered("SUPA-1") }, "SUPA"), null);
  assert.equal(numbering.afterSave({ path: "areas/menu.md", text: NOTE, before: null }, "SUPA"), null);
});

const three = () => {
  const projects = ["a", "b", "c"].map((name) => ({ path: `projects/${name}/about.md`, id: null }));
  return { projects, notes: Object.fromEntries(projects.map(({ path }) => [path, NOTE])) };
};

test("a pass numbers above every id it knows of, and a note that changed under it is skipped", async () => {
  const { projects, notes } = three();
  const { host } = hostWith({ notes });
  const replace = host.replace;
  host.replace = async (path, ...rest) => {
    if (path === projects[1].path) throw Object.assign(new Error("changed"), { code: "CONFLICT" });
    return replace(path, ...rest);
  };
  const { result, at } = await numbering.fill({ projects, top: 40, start: 0, dryRun: false, maxWrites: 32 }, host);
  assert.equal(at, 3);
  assert.deepEqual([result.numbered, result.skipped, result.left, result.first, result.last], [2, 1, 0, "SUPA-41", "SUPA-43"]);
});

test("a pass that reaches its limit stops at that project, however deep the limit's error is, and skips none", async () => {
  const limit = Object.assign(new Error("limit"), { code: "WRITE_BUDGET_EXCEEDED" });
  const wrapped = Object.assign(new Error("could not save", { cause: new Error("storage", { cause: limit }) }), { code: "STORAGE_WRITE_FAILED" });
  for (const error of [limit, wrapped]) {
    const { projects, notes } = three();
    const { host } = hostWith({ notes });
    const replace = host.replace;
    host.replace = async (path, ...rest) => {
      if (path !== projects[0].path) throw error;
      return replace(path, ...rest);
    };
    const { result, at } = await numbering.fill({ projects, top: 0, start: 0, dryRun: false, maxWrites: 32 }, host);
    assert.equal(at, 1);
    assert.deepEqual([result.numbered, result.skipped, result.left], [1, 0, 2]);
  }
  const loop = new Error("loop");
  loop.cause = loop;
  assert.equal(limitReached(loop), false);
  assert.equal(limitReached(null), false);
});

test("a sealed note is never read for an id or written", async () => {
  const none = { next: () => assert.fail("a number was taken") };
  assert.equal(await numbering.onWrite({ path: PATH, content: NOTE, stored: "sealed" }, hostWith(none).host), NOTE);
  assert.equal(numbering.afterSave({ path: PATH, text: "sealed", before: null }, "SUPA"), null);
  const { host, calls } = hostWith({ ...none, notes: { [PATH]: "sealed" } });
  const { result } = await numbering.fill({ projects: [{ path: PATH, id: null }], top: 0, start: 0, dryRun: false, maxWrites: 32 }, host);
  assert.deepEqual([result.numbered, result.skipped, calls], [0, 1, []]);
});

test("a pass goes on from where the last one stopped, and leaves a note numbered since the list was read", async () => {
  const { projects, notes } = three();
  notes[projects[1].path] = numbered("SUPA-9");
  const { host, calls } = hostWith({ notes });
  const { result, at } = await numbering.fill({ projects, top: 9, start: 1, dryRun: false, maxWrites: 32 }, host);
  assert.deepEqual([at, result.numbered, result.skipped], [3, 1, 1]);
  assert.deepEqual(calls.map(([, path]) => path), [projects[2].path]);
});

test("only the first front note a folder holds is numbered", async () => {
  const other = { facts: [{ path: PATH, properties: {} }] };
  assert.equal(await numbering.onWrite({ path: "projects/menu/README.md", content: NOTE, stored: null }, hostWith(other).host), NOTE);
});

test("each certain copy gets the next number once; what can't be told or written is named, and a full call says so", async () => {
  const note = (path, created) => ({ path, created });
  const repeats = [
    { id: "SUPA-1", notes: [note("a", 1), note("a-copy", 9)] },
    { id: "SUPA-2", notes: [note("b", 1), note("c", 2)] },
    { id: "SUPA-3", notes: [note("d", 1), note("words", 9), note("renamed", 9), note("unread", 9), note("busy", 9), note("elsewhere", 9)] },
    { id: "SUPA-4", notes: [note("e", 1), note("e-moved", 9)] },
  ];
  const projects = new Set(["a", "a-copy", "b", "c", "d", "words", "renamed", "unread", "busy", "e", "e-moved"]);
  const world = () => {
    const made = hostWith({
      last: 4,
      notes: {
        a: numbered("SUPA-1"), "a-copy": numbered("SUPA-1"), d: numbered("SUPA-3"), words: numbered("SUPA-3 # ask Ann"), renamed: numbered("SUPA-8"),
        busy: numbered("SUPA-3"), elsewhere: numbered("SUPA-3"),
        // The project was moved to its copy's place after the list was read: nothing is left where it was.
        "e-moved": numbered("SUPA-4"),
      },
    });
    const { replace } = made.host;
    made.host.replace = async (path, ...rest) => { if (path === "busy") throw new Error("somebody is saving it"); return replace(path, ...rest); };
    return made;
  };
  const settle = (host, maxWrites = 32) => numbering.settle({ repeats, projects, off: { at: 5, last: 4 }, top: 8, maxWrites }, host);
  const { host, notes, calls } = world();
  const before = { ...notes };
  const done = await settle(host);
  assert.deepEqual(done, {
    renumbered: [{ path: "a-copy", from: "SUPA-1", to: "SUPA-9" }],
    unsettled: [
      { id: "SUPA-2", notes: ["b", "c"] },
      { id: "SUPA-3", notes: ["d", "words", "renamed", "unread", "busy", "elsewhere"] },
      { id: "SUPA-4", notes: ["e", "e-moved"] },
    ],
    more: false,
  });
  assert.deepEqual(calls, [["replace", "a-copy", "v:a-copy"]]);
  assert.deepEqual(notes, { ...before, "a-copy": numbered("SUPA-9") }, "no other note changes");
  const short = world();
  assert.deepEqual(await settle(short.host, 0), { renumbered: [], unsettled: [], more: true });
  assert.deepEqual(short.calls, []);
});

test("a copy gets numbers of its own in one ask, and none that brings no id of ours is touched", async () => {
  const asked = [];
  const nextOf = async (count) => (asked.push(count), Array.from({ length: count }, (_, i) => 7 + i));
  const copy = (notes, over = {}) => numbering.onCopy(notes, hostWith({ nextOf, ...over }).host);
  const notes = [
    { path: PATH, content: numbered("SUPA-1") },
    { path: "projects/menu/notes.md", content: "# Notes\n" },
    { path: "projects/other/about.md", content: numbered("SUPA-2") },
    { path: "inbox/ticket.md", content: numbered("ENG-42") },
    { path: "inbox/sealed.md", content: "sealed SUPA-3" },
    { path: "projects/plain/about.md", content: NOTE },
  ];
  const after = [numbered("SUPA-7"), "# Notes\n", numbered("SUPA-8"), numbered("ENG-42"), "sealed SUPA-3", NOTE];
  assert.deepEqual(await copy(notes), after);
  assert.deepEqual(asked, [2]);
  assert.deepEqual(await copy(notes.slice(1, 2)), ["# Notes\n"]);
  assert.deepEqual(asked, [2], "a copy with no project asks for nothing");
  assert.deepEqual(await copy(notes, { isOn: async () => false, nextOf: () => assert.fail("a number was taken") }), notes.map(({ content }) => content));
});

test("a copy no number came for keeps no id, never the original's", async () => {
  const notes = [{ path: PATH, content: numbered("SUPA-1") }, { path: "projects/other/about.md", content: numbered("SUPA-2") }];
  const copy = (nextOf) => numbering.onCopy(notes, hostWith({ nextOf }).host);
  assert.deepEqual(await copy(async () => { throw new Error("down"); }), [NOTE, NOTE]);
  assert.deepEqual(await copy(async () => [9]), [numbered("SUPA-9"), NOTE]);
});
