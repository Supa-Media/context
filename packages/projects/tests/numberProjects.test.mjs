/**
 * Numbering one note, and opening a project where a name is taken, over stand-in notes.
 *
 * Sabotage, confirmed: with one try the first two tests fail; without `sees`, the last.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { numberProjects } from "../numberProjects.js";
import { openProject } from "../openProject.js";

const answer = (text) => ({ said: text });
const refuse = (text) => ({ said: text, isError: true });
const PATH = "projects/kitchen/about.md";

/** One note, whose first `clashes` saves find it changed by somebody else. */
function oneNote(clashes) {
  let note = { path: PATH, text: "# Kitchen\n", etag: "e0", kind: null, sealed: false };
  const saves = [];
  return {
    saves,
    notes: {
      answer,
      refuse,
      read: async () => note,
      async save(asked) {
        saves.push(asked.etag);
        if (saves.length <= clashes) {
          note = { ...note, text: `# Kitchen ${saves.length}\n`, etag: `e${saves.length}` };
          return { problem: "conflict: it changed", conflict: true };
        }
        const text = asked.text.replace(/^id:$/m, "id: SUPA-7");
        assert.equal(asked.holds(text), true);
        assert.equal(asked.holds(asked.text), false, "a save that filled no id is refused");
        note = { ...note, text, etag: "done" };
        return { answer: answer("written") };
      },
    },
  };
}

test("a note changed while it is numbered is read again and numbered once, with the other change kept", async () => {
  const { notes, saves } = oneNote(1);
  const said = await numberProjects({ path: PATH }, { notes, owner: true });
  assert.deepEqual(said, answer(`${PATH} is a project now: SUPA-7.`));
  assert.deepEqual(saves, ["e0", "e1"]);
  assert.match((await notes.read()).text, /# Kitchen 1/);
});

test("a note that keeps changing is given up on after the second try", async () => {
  const { notes, saves } = oneNote(9);
  const said = await numberProjects({ path: PATH }, { notes, owner: true });
  assert.equal(said.isError, true);
  assert.equal(saves.length, 2);
});

test("a name held by a note the caller can't see is refused without naming it or reading it", async () => {
  const read = [];
  const notes = {
    answer,
    refuse,
    sees: () => false,
    taken: async () => new Set([PATH]),
    stored: async (path) => void read.push(path) ?? null,
    save: async () => assert.fail("nothing may be written"),
  };
  const said = await openProject(notes, { slug: "kitchen", title: "Kitchen", priority: "P2", builder: "Wren" }, { hasNoInbox: async () => false });
  assert.deepEqual(said, refuse("Cannot open a project here."));
  assert.deepEqual(read, []);
});
