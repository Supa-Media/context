/**
 * Who may read, find and list a note in the trash from the control plane (`lib/trash/bin.ts`
 * `rulesAsTrashed`).
 *
 * A trashed row is judged by the setting it took with it. With none of its own it is its owner's only.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - `rulesAsTrashed` answering `live` where the trash holds no setting;
 *  - the text judged without `rulesAsTrashed`;
 *  - drop the sealed rules from `rulesAsTrashed`.
 */

import { trashRows } from "../rowEdits.helpers";
import { describe, expect, test } from "vitest";
import { api, internal } from "../../_generated/api";
import type { FileStore } from "../../functions/lib/fileOps";
import { readTrashedText } from "../../functions/lib/fileOps/trashedReading";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { mirrorFile } from "../../functions/lib/nodes/privacyMirror";
import { readerMirror, rulesForReaders } from "../../functions/lib/nodes/readerRules";
import { PRIVACY_KEY, PrivacyOverrides, SEALED, canSee } from "../../functions/lib/privacy";
import { rulesAsTrashed } from "../../functions/lib/trash/bin";
import { keyedFixture } from "../nodes/keyedFixture.helpers";
import { OWNER, TEAM, start, type Fixture } from "../nodes/moveFixture.helpers";

const NOTE = "1-projects/secret/codes.md";
const FOLDER = "1-projects/secret";

/** The store an operation is judged through: `privacy.md` answers with the rows' rules, as the barrier hands them. */
async function rowsStore(f: Fixture): Promise<FileStore> {
  const served = mirrorFile(await f.t.run(async (ctx) => await readerMirror(ctx as never, f.ws)));
  return new Proxy(f.store, {
    get(target, key) {
      if (key === "get") return async (path: string) => (path === PRIVACY_KEY ? served : await target.get(path));
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as FileStore;
}

/** Trash `path` as its owner does, with the trail the console writes. */
async function trash(f: Fixture, path: string): Promise<string> {
  const to = await trashRows(f.t, f.ws, path);
  await f.t.mutation(internal.functions.audit.recordEvent, {
    workspaceId: f.ws,
    actorUserId: f.ownerId,
    action: "file.archive",
    paths: [path, to],
    details: { files: 1, recoverable: true, trash: true },
  });
  return to;
}

const text = async (f: Fixture, path: string, key: string, clearance: typeof OWNER) => {
  const at = await f.t.run(async (ctx) => (await nodeAt(ctx.db, f.ws, key))?.storageKey);
  return (await readTrashedText(await rowsStore(f), { path, trash: key, key: at, clearance })).text;
};
const place = (f: Fixture, who: Fixture["owner"], path: string) =>
  who.query(api.functions.trashedNotes.trashedNote, { workspaceId: f.ws, path });
const titles = async (f: Fixture, who: Fixture["owner"]) =>
  (await who.query(api.functions.trash.listTrash, { workspaceId: f.ws })).items.map((item) => item.path);
/** The row's own setting, or `null` when it carries none. */
const baseAt = async (f: Fixture, path: string) => await f.t.run(async (ctx) => (await nodeAt(ctx.db, f.ws, path))?.access?.base ?? null);
const teammateSees = async (f: Fixture, path: string) =>
  await f.t.run(async (ctx) => {
    const { rules, overrides } = await rulesForReaders(ctx as never, f.ws);
    return canSee(path, TEAM.scope, rules, overrides, TEAM.names);
  });
async function setBase(f: Fixture, path: string, base: "private" | "team") {
  await f.t.mutation(internal.functions.nodesAccess.setOperationTier, { workspaceId: f.ws, path, base });
}

const NOT_FOUND = { data: { code: "FILE_NOT_FOUND" } };

describe.each([
  ["first", async (f: Fixture) => void (await start(f, FOLDER, "1-projects/hidden"))],
  ["second", async (f: Fixture) => void (await trash(f, FOLDER))],
])("a trashed note with no setting of its own, %s case", (_, after) => {
  async function setting() {
    const f = await keyedFixture();
    // A second note, so the folder stands.
    await start(f, "3-resources/r.md", `${FOLDER}/other.md`);
    const key = await trash(f, NOTE);
    await after(f);
    return { f, key };
  }

  test("a teammate is not given its text, its place or its title", async () => {
    const { f, key } = await setting();
    await expect(text(f, NOTE, key, TEAM)).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
    expect(await place(f, f.member, NOTE)).toBeNull();
    expect(await titles(f, f.member)).toEqual([]);
  });

  test("its owner is given all three", async () => {
    const { f, key } = await setting();
    expect(await text(f, NOTE, key, OWNER)).toBe(`bytes of ${NOTE}\n`);
    // The newest trail entry naming it: its own, or the folder's when that went after it.
    expect(await place(f, f.owner, NOTE)).toMatchObject({ trash: expect.stringMatching(/\/1-projects\/secret\/codes\.md$/) });
    expect(await titles(f, f.owner)).toContain(NOTE);
  });
});


test("going into the trash writes no setting", async () => {
  const f = await keyedFixture();
  expect(await baseAt(f, await trash(f, "1-projects/keep.md"))).toBeNull();
});

test("a sealed place stays sealed in the trash, and only the trash's own settings are read", () => {
  const live = {
    rules: [
      { prefix: "a", vis: "team" as const },
      { prefix: "a/chats", vis: SEALED as never },
      { prefix: ".context/trash/s/a/b", vis: "team" as const },
      { prefix: ".context/trash/s-2/a/c", vis: "team" as const },
    ],
    overrides: new PrivacyOverrides(),
  };
  const { rules, overrides } = rulesAsTrashed(live, ".context/trash/s");
  const sees = (path: string, scope: "private" | "team") => canSee(path, scope, rules, overrides);
  expect(sees("a/b/n.md", "team")).toBe(true);
  expect(sees("a/c/n.md", "team")).toBe(false);
  expect(sees("a/n.md", "team")).toBe(false);
  expect(sees("a/n.md", "private")).toBe(true);
  expect(sees("a/chats/n.md", "private")).toBe(false);
});
