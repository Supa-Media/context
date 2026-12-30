import { expect, test } from "@jest/globals";
import { noteProperties } from "../../mcp/src/lists.js";
import { writeNoteProperties, type NoteReadWrite } from "../features/console/files/listBlock/writeProperty";
import { folderItems } from "../features/console/files/folderPage/model";
import { planUnpark } from "../features/console/files/folderPage/tasks/backlogFolder";
import { taskRefOf } from "../features/console/files/folderPage/tasks/taskEdits";
import { planPark, runPlanned } from "../features/console/files/folderPage/tasks/taskWrites";

test.each(["park", "unpark"])("%s keeps the existing folder command for a list-shaped status", async mode => {
  const folder = mode === "park" ? "jobs" : "jobs/backlog";
  const path = folder + "/a.md";
  let text = "---\nstatus: [doing]\n---\n# A";
  const notes = [{ path, properties: noteProperties(text) }];
  const [item] = folderItems(folder, [{ kind: "file", path, name: "a.md" }], notes).items;
  const task = taskRefOf(item);
  const action = mode === "park"
    ? planPark(task, { "not-started": ["backlog"], "in-progress": ["doing"], done: ["done"] })
    : planUnpark(task, folder, "done", { folder: "jobs", notes });
  const io: NoteReadWrite = {
    read: async () => ({ text, etag: "before" }),
    write: async (_path, next, expected) => { expect(expected).toBe("before"); text = next; },
  };
  const result = await runPlanned({
    move: async () => {}, create: async () => {},
    setProperties: (...args) => writeNoteProperties(io, ...args),
  }, action);
  expect(result.ok).toBe(true);
  expect(text).toContain(mode === "park" ? "status: backlog" : "status: done");
});

test("a directory edit follows the same note ID and rejects a replacement at the old path", async () => {
  let noteId = "original";
  let writes = 0;
  const io: NoteReadWrite = {
    read: async () => ({ text: "---\nstatus: doing\n---\n# A", etag: "before", noteId }),
    write: async (_, next, expected, onlyCurrent, id) => {
      expect(next).toContain("status: done");
      expect([expected, onlyCurrent, id]).toEqual(["before", true, "original"]);
      writes++;
    },
  };
  const edit = () => writeNoteProperties(io, "projects/a.md", [["status", "done"]], { noteId: "original" });
  expect(await edit()).toBeNull();
  noteId = "replacement";
  expect(await edit()).toMatch(/note changed/i);
  expect(writes).toBe(1);
});
