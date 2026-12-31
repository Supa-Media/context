// The gateway's tools ask the apps about a note through one binding (SUPA-542; `src/apps/notes.js`). With Projects taken
// out, each carries on as it does for an ordinary note, and a second app can answer beside it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { noteBindings } from "../src/apps/bindings/notes.js";
import { queryBindings } from "../src/apps/bindings/query.js";
import { noteQuestions } from "../src/apps/notes.js";
import { frontNoteHome } from "../src/lists/frontNotes.js";
import { queryExtension } from "../src/queryExtensions.js";
import { parseSheet } from "../src/sheets/csv.js";

const LIFECYCLE = "projects/x/lifecycle.csv";
const sheet = parseSheet("id:text,step:text,state:text\nbrief,Brief,active\n");
const store = {
  actor: { workspaceSlug: "demo" },
  objectFacts: async ({ ask }) => {
    if (ask === "projectIdFind") return { paths: ["projects/x/about.md"] };
    if (ask === "projectIds") return { projects: [{ path: "projects/x/about.md", id: "DEMO-1" }] };
    if (ask === "props") return { props: [{ path: "projects/x/about.md", props: JSON.stringify({ properties: { priority: "P1" } }) }] };
    return null;
  },
  objectBots: { lifecycleUnknown: async () => [{ path: LIFECYCLE, stepName: "Brief", name: "Nobody" }] },
};
const asOwner = [store, "private", [], undefined];

test("Projects answers for its ids, its one note, its sheet's columns and its health sections", async () => {
  const ask = noteQuestions(noteBindings);
  assert.equal(await ask.noteForId(store, "DEMO-1"), "projects/x/about.md");
  assert.equal(await ask.noteForId(store, "projects/x/about.md"), null);
  assert.match(ask.copyProblem("---\nid: DEMO-1\n---\n"), /project's own note/);
  assert.equal(ask.copyProblem("# Plain"), null);
  assert.deepEqual(ask.sheetForRows(LIFECYCLE, sheet).columns.map((column) => column.name), ["id", "step", "state", "by", "at", "link"]);
  assert.equal(ask.sheetForRows("logs/weight.csv", sheet), sheet);
  const kept = "id,step,state\nbrief,Brief,active\n";
  assert.deepEqual(ask.indexedSheet("id,step,state,secret\nbrief,Brief,active,x\n"), [kept, kept]);
  assert.deepEqual(ask.indexedSheet("id,step,state\n"), ["id,step,state\n", "id,step\n"], "one without steps, from either copy");
  assert.deepEqual(ask.indexedSheet("id,step\na,A\na,B\n"), ["id,step\na,A\na,B\n"], "a step left out of the rows is never taken for right");
  const sections = await ask.healthSections(...asOwner);
  assert.equal(sections.length, 2);
  assert.match(sections[0], /projects\/x\/about\.md: no owner, builder/);
  assert.match(sections[1], /Nobody/);
  // Where the object can't say who is unreached, that section says nothing and the other still does.
  const unserved = { ...store, objectBots: { lifecycleUnknown: async () => null } };
  assert.equal(await noteBindings.projects.healthSections[1](unserved), null);
  // A team member is told of no project the workspace keeps from them.
  const seen = async (visibility) => (await ask.healthSections(store, "team", [{ prefix: "projects", vis: visibility }], new Map())).join("\n");
  assert.match(await seen("team"), /projects\/x\/about\.md: no owner/);
  assert.doesNotMatch(await seen("private"), /projects\/x\/about\.md/);
});

test("with no app here every tool carries on as for an ordinary note", async (t) => {
  const none = noteQuestions({});
  assert.equal(await none.noteForId(store, "DEMO-1"), null);
  assert.equal(none.copyProblem("---\nid: DEMO-1\n---\n"), null);
  assert.equal(none.sheetForRows(LIFECYCLE, sheet), sheet);
  assert.equal(none.indexedSheet("id,step\nbrief,Brief\n"), null);
  assert.deepEqual(await none.healthSections(...asOwner), []);
  assert.ok(queryExtension({ diagnose: true }));
  assert.equal(queryExtension({}), null);
  const { projects } = queryBindings;
  t.after(() => { queryBindings.projects = projects; });
  delete queryBindings.projects;
  assert.equal(queryExtension({ diagnose: true }), null);
});

test("a second app answers beside the first, in order, and one that fails takes nothing with it", async () => {
  const ask = noteQuestions({
    first: { noteForId: async () => null, healthSections: [async () => { throw new Error("no"); }, async () => null], sheetForRows: (_path, given) => [...given, "a"] },
    second: { noteForId: async (_store, id) => `areas/${id}.md`, copyProblem: () => "one only", healthSections: [async () => "## Areas"], sheetForRows: (_path, given) => [...given, "b"] },
  });
  assert.equal(await ask.noteForId({}, "ops"), "areas/ops.md");
  assert.equal(ask.copyProblem(""), "one only");
  assert.deepEqual(ask.sheetForRows("x.csv", []), ["a", "b"]);
  assert.deepEqual(await ask.healthSections({}), ["## Areas"]);
});

test("what a front note stands for, whatever its letter case", () => {
  for (const [path, home] of [["projects/x/about.md", "projects/x"], ["areas/ops/README.md", "areas/ops"], ["projects/x/About.md", "projects/x"], ["projects/x.md", "projects/x.md"], ["about.md", "about.md"]]) {
    assert.equal(frontNoteHome(path), home);
  }
});
