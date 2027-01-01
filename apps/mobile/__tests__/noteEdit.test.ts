/** A note changed in place by a folder page (`useTaskHost`): only over the version that was read. */
import { describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { noteEdit } from "../features/console/panes/browsePane/useTaskHost";

const PATH = "data/team/about.md";
const note = { path: PATH, text: "one", etag: "v1", encrypted: false };

function setup(read: Partial<typeof note> | (() => never) = {}) {
  const write = jest.fn(async (_note: { path: string; text: string; expectedEtag: string }) => null);
  const told = jest.fn();
  const edit = noteEdit(async () => (typeof read === "function" ? read() : { ...note, ...read }), write, told);
  return { edit, write, told };
}

describe("noteEdit", () => {
  test("writes the change over the version it read, and says which note changed", async () => {
    const { edit, write, told } = setup();
    expect(await edit(PATH, (text) => text + " two")).toBeNull();
    expect(write.mock.calls).toEqual([[{ path: PATH, text: "one two", expectedEtag: "v1" }]]);
    expect(told.mock.calls).toEqual([[PATH]]);
  });

  test.each<[string, Parameters<typeof setup>[0], (text: string) => string | null]>([
    ["a note that moved", { path: "data/other/about.md" }, (text) => text + "!"],
    ["an encrypted note", { encrypted: true }, (text) => text + "!"],
    ["a note with no version", { etag: "" }, (text) => text + "!"],
    ["a change that was called off", {}, () => null],
    ["a read that failed", () => { throw new ConvexError({ code: "NOT_FOUND", message: "Gone." }); }, (text) => text + "!"],
  ])("never writes over %s", async (_what, read, change) => {
    const { edit, write, told } = setup(read);
    expect(await edit(PATH, change)).toEqual(expect.any(String));
    expect([write.mock.calls.length, told.mock.calls.length]).toEqual([0, 0]);
  });

  test("a save in between is refused and said", async () => {
    const write = async () => { throw new ConvexError({ code: "CONFLICT", message: "Somebody else saved." }); };
    expect(await noteEdit(async () => note, write, () => {})(PATH, (text) => text + "!")).toEqual(expect.any(String));
  });
});

/** BrowseDocument draws the whole console, so its two lines that matter here are read, not run. */
test("the Areas app is drawn in the note's place, and never for a visitor", () => {
  const source = readFileSync(join(__dirname, "../features/console/panes/browsePane/BrowseDocument.tsx"), "utf8");
  expect(source).toMatch(/useAreasAppSlot\(compact, \{\s*host: data\.visitor !== undefined \|\| covered \? undefined : folderPage,/);
  expect(source).toMatch(/: areasSlot !== null \? areasSlot :/);
});
