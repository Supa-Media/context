import { describe, expect, test } from "@jest/globals";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";
import { PAGE_DEPTH, readFolder } from "../features/console/files/folderPage/pageCache";
import { helpersOf } from "../features/console/files/folderPage/areas/botHelpers";
import { readBotHelperNotes } from "../features/console/files/folderPage/areas/useBotHelperNotes";

describe("reading the open bot's helper folder", () => {
  test.each(["bots/forge/about.md", "bots/nora/forge/about.md"])("finds helpers below the normal page depth: %s", async (cardPath) => {
    const folder = cardPath.slice(0, cardPath.lastIndexOf("/"));
    const helper: ListNote = { path: `${folder}/helpers/session.md`, properties: { kind: "helper", task: "Fix the panel", status: "working" } };
    const all: ListNote[] = [{ path: cardPath, properties: {} }, helper];
    const calls: string[] = [];
    const source: FolderListSource = {
      load: async (at, subfolders, depth) => {
        calls.push(at);
        const prefix = `${at}/`;
        return { complete: true, notes: all.filter((note) => note.path.startsWith(prefix) && (subfolders ? depth === undefined || (note.path.slice(prefix.length).split("/").length <= depth || (note.path.slice(prefix.length).split("/").length === depth + 1 && note.path.endsWith("/about.md"))) : !note.path.slice(prefix.length).includes("/"))) };
      },
    };
    const page = await readFolder(source, "bots");
    expect(PAGE_DEPTH).toBe(2);
    expect(page.notes).not.toContain(helper);
    const found = await readBotHelperNotes(source, cardPath);
    expect(helpersOf({ name: "Forge", card: { path: cardPath } }, found ?? []).map((row) => row.task)).toEqual(["Fix the panel"]);
    expect(calls).toContain(`${folder}/helpers`);
  });
});
