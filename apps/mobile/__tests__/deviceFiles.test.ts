/**
 * A workspace hosted on this Mac, through the same file actions the cloud answers.
 * `__tests__/support/fakeMac.ts` says how to run this file against the real engine.
 */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { deviceFiles, type DeviceFiles } from "../features/console/files/device/deviceFiles";
import { deviceActions } from "../features/console/files/device/deviceActions";
import { NOT_ON_THIS_MAC } from "../features/console/files/device/deviceWords";
import { fakeMac, type FakeMac } from "./support/fakeMac";

let mac: FakeMac;
let files: DeviceFiles;
beforeEach(() => {
  mac = fakeMac();
  files = deviceFiles("w1", mac.localNotes);
});

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as { data?: { code?: string } }).data?.code;
  }
  return "no refusal";
};
const names = async (path: string) => (await files.listFiles({ path })).entries.map((entry) => entry.name).sort();
const put = (path: string, text: string) => files.writeNote({ path, text });

describe("notes on this computer", () => {
  test("a note is made in folders that did not exist, listed, read and saved again", async () => {
    const made = await put("projects/site/plan.md", "# Plan\n");
    expect(await names("")).toEqual(["projects"]);
    expect(await names("projects/site")).toEqual(["plan.md"]);
    expect(await files.readNote({ path: "projects/site/plan.md" })).toMatchObject({ text: "# Plan\n", etag: made.etag, readOnly: false });
    const saved = await files.writeNote({ path: "projects/site/plan.md", text: "# Plan\n\nMore", expectedEtag: made.etag });
    expect(saved.etag).not.toBe(made.etag);
    expect((await files.readNote({ path: "projects/site/plan.md" })).text).toBe("# Plan\n\nMore");
    expect(mac.asked.every(({ workspace }) => workspace === "w1")).toBe(true);
  });

  test("a save over an older version is a conflict that names the newer one, and loses nothing", async () => {
    const made = await put("a.md", "one");
    const newer = await files.writeNote({ path: "a.md", text: "two", expectedEtag: made.etag });
    await expect(files.writeNote({ path: "a.md", text: "three", expectedEtag: made.etag }))
      .rejects.toMatchObject({ data: { code: "CONFLICT", currentEtag: newer.etag } });
    expect(await codeOf(put("a.md", "a second new note"))).toBe("CONFLICT");
    expect((await files.readNote({ path: "a.md" })).text).toBe("two");
  });

  test("a note opened here and moved from anywhere else is read at its new name, until it is in the trash", async () => {
    await put("plan.md", "words");
    await files.readNote({ path: "plan.md" });
    const elsewhere = deviceFiles("w1", mac.localNotes);
    await elsewhere.moveEntry({ from: "plan.md", to: "area/renamed.md" });
    expect(await files.readNote({ path: "plan.md" })).toMatchObject({ path: "area/renamed.md", text: "words" });
    await put("plan.md", "another note");
    expect(await files.readNote({ path: "plan.md" })).toMatchObject({ path: "plan.md", text: "another note" });
    // A name freed from here, or given to a new note, never leads to the one that had it before.
    await files.moveEntry({ from: "plan.md", to: "titled.md" });
    expect(await codeOf(files.readNote({ path: "plan.md" }))).toBe("FILE_NOT_FOUND");
    await files.readNote({ path: "area/renamed.md" });
    await elsewhere.moveEntry({ from: "area/renamed.md", to: "trash/renamed.md" });
    expect(await codeOf(files.readNote({ path: "area/renamed.md" }))).toBe("FILE_NOT_FOUND");
  });

  test("moving keeps the words, follows the heading when asked, and refuses a taken name", async () => {
    await put("old-name.md", "# Old name\n\nwords");
    await put("taken.md", "mine");
    expect(await codeOf(files.moveEntry({ from: "old-name.md", to: "taken.md" }))).toBe("DESTINATION_EXISTS");
    const moved = await files.moveEntry({ from: "old-name.md", to: "area/new-name.md", followHeading: true });
    const note = await files.readNote({ path: "area/new-name.md" });
    expect(note.text).toContain("words");
    expect(note.text).not.toContain("Old name");
    expect(moved.etag).toBe(note.etag);
    expect(await codeOf(files.readNote({ path: "old-name.md" }))).toBe("FILE_NOT_FOUND");
    expect((await files.readNote({ path: "taken.md" })).text).toBe("mine");
  });

  test("a folder can't be moved or copied into itself, and nothing is made trying", async () => {
    await put("one/a.md", "a");
    expect(await codeOf(files.moveEntry({ from: "one", to: "one/two/one" }))).toBe("PATH_INVALID");
    expect(await codeOf(files.copyEntry({ from: "one", to: "one/copy" }))).toBe("PATH_INVALID");
    expect(await names("one")).toEqual(["a.md"]);
  });

  test("Delete keeps the note in trash, twice over, and it can be put back", async () => {
    await put("a.md", "first");
    const first = await files.trashEntry({ path: "a.md" });
    await put("a.md", "second");
    const second = await files.trashEntry({ path: "a.md" });
    expect(second.to).not.toBe(first.to);
    expect(await names("trash")).toHaveLength(2);
    await files.restoreTrashEntry({ from: first.to, to: "a.md" });
    expect((await files.readNote({ path: "a.md" })).text).toBe("first");
  });

  test("a folder is copied with everything in it, and a duplicate gets a free name", async () => {
    await put("one/a.md", "a");
    await put("one/deep/b.md", "b");
    await files.copyEntry({ from: "one", to: "two" });
    expect((await files.readNote({ path: "two/deep/b.md" })).text).toBe("b");
    const copy = await files.duplicateEntry({ path: "one/a.md" });
    expect(copy.to).not.toBe("one/a.md");
    expect((await files.readNote({ path: copy.to })).text).toBe("a");
  });

  test("search finds a note by its name and by its words, once each, inside the folder asked", async () => {
    await put("area/budget.md", "budget numbers");
    await put("other.md", "the budget again");
    const found = async (prefix?: string) => (await files.searchContext("budget", prefix)).hits.map((hit) => hit.path).sort();
    expect(await found()).toEqual(["area/budget.md", "other.md"]);
    expect(await found("area/")).toEqual(["area/budget.md"]);
    expect((await files.searchContext("  ")).hits).toEqual([]);
  });

  test("rows put in order, a Sort setting and an icon are kept there and follow the folder", async () => {
    for (const path of ["a", "b", "c", "c/in"]) await files.createDirectory({ path });
    await files.arrangeRows("", ["c", "gone", "a", "b"]);
    const orders = async () => (await files.listFiles({ path: "" })).entries.sort((x, y) => x.order! - y.order!).map((entry) => entry.name);
    expect(await orders()).toEqual(["c", "a", "b"]);
    await files.sortFolder("c", "name-desc");
    await files.sortFolder("", "edited-desc");
    await files.setIcon("c", "🍳");
    await files.moveEntry({ from: "c", to: "z" });
    expect(await orders()).toEqual(["z", "a", "b"]);
    expect((await files.listFiles({ path: "z/in" })).sort).toBe("name-desc");
    expect((await files.listFiles({ path: "a" })).sort).toBeUndefined();
    // Said with the list of the top, to whoever draws the tree.
    const looked: unknown[] = [];
    await deviceFiles("w1", mac.localNotes, true, (looks) => looked.push(looks)).listFiles({ path: "" });
    expect(looked).toEqual([{ sort: "edited-desc", icons: [{ path: "z", icon: "🍳" }] }]);
    expect(await codeOf(files.arrangeRows("", Array.from({ length: 501 }, (_, at) => `f${at}`)))).toBe("TOO_MANY");
    await files.sortFolder("", null, true);
    expect((await files.listFiles({ path: "z" })).sort).toBeUndefined();
  });

  test("an older Context app there is said to need an update, and draws no icons", async () => {
    await files.createDirectory({ path: "a" });
    const looked: unknown[] = [];
    const older = deviceFiles("w1", async (workspace, command) =>
      ["arrange", "sort", "icon", "looks"].includes(String(command.op)) ? { ok: false, status: 400 } : await mac.localNotes(workspace, command), true, (looks) => looked.push(looks));
    for (const run of [older.arrangeRows("", ["a"]), older.sortFolder("a", "custom"), older.setIcon("a", "🍳")]) {
      await expect(run).rejects.toMatchObject({ data: { code: "NOT_AVAILABLE", message: "Update the Context app on the computer this workspace is on to do this." } });
    }
    expect((await older.listFiles({ path: "" })).entries).toHaveLength(1);
    expect(looked).toEqual([{ sort: null, icons: [] }]);
  });

  test("the list of notes leaves sheets out unless they are asked for", async () => {
    await put("a.md", "a");
    await put("b.csv", "x,y");
    expect((await files.notePathsAction({})).paths).toEqual(["a.md"]);
    expect((await files.notePathsAction({ withSheets: true })).paths.sort()).toEqual(["a.md", "b.csv"]);
  });

  test("a computer that can't answer is a failure to try again, never a refusal of the words", async () => {
    mac.refuseWith(403);
    expect(await codeOf(put("a.md", "words"))).toBe("STORAGE_FAILED");
    const dead = deviceFiles("w1", async () => { throw new Error("gone"); });
    expect(await codeOf(dead.listFiles({ path: "" }))).toBe("STORAGE_FAILED");
  });
});

test("what the computer can't do yet says so, and asks nobody", async () => {
  const actions = deviceActions("w1", mac.localNotes, () => undefined);
  await expect(actions.submitFormAction({} as never)).rejects.toMatchObject({ data: { message: NOT_ON_THIS_MAC } });
  expect(mac.asked).toEqual([]);
});
