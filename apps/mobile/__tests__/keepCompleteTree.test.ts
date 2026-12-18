/**
 * A FOLDER LIST KEEPS ITS LAST COMPLETE ANSWER UNTIL A NEW ONE ARRIVES.
 *
 * SUPA-242, piece 2. 2026-12-17, 9:08 AM ET, PR 960's deploy restarted the
 * workspace's object: the Bots page said "No bots yet" and a bot folder said it
 * had no card until a reload. The server either failed or answered "not yet"
 * (`available: false`), and the list drew that as the whole folder.
 *
 * Now an answer the server could not finish never replaces a complete one, a
 * failure is answered with the complete one, a refusal never is, and a new
 * complete answer swaps in at once. All behind the piece's off switch.
 *
 * Sabotage, confirmed: returning `list` unconditionally from `keepComplete`
 * fails "a not-yet answer keeps the last complete list"; dropping the refusal
 * check in `heldComplete` fails "a refusal is never answered with the kept list".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { folderListSource, type FolderListIO } from "../features/offline/folderListSource";
import type { FolderNotesPage } from "../features/offline/serverLists";
import { KEEP_COMPLETE_TREE_KEY } from "../features/offline/keepCompleteTree";
import type { ListNote } from "../features/console/files/listBlock/model";

type Answer = FolderNotesPage | Error;

const row = (path: string) => ({ path, props: JSON.stringify({ properties: {}, heading: path }) });
const whole = (...paths: string[]): FolderNotesPage => ({ available: true, notes: paths.map(row), missing: [], cursor: null });
const notYet: FolderNotesPage = { available: false, notes: [], missing: [], cursor: null };
const refusal = () => new ConvexError({ code: "FORBIDDEN", message: "You no longer have access." });

function source(answers: Answer[], options: { deviceFirst?: boolean; front?: (readonly ListNote[] | Error)[] } = {}) {
  const io = {
    folderNotes: async () => {
      const next = answers.shift();
      if (next === undefined) throw new Error("no answer queued");
      if (next instanceof Error) throw next;
      return next;
    },
    readNotes: async () => [],
    frontNotes: async () => {
      const next = options.front?.shift();
      if (next === undefined) throw new Error("no answer queued");
      if (next instanceof Error) throw next;
      return next;
    },
  } as unknown as FolderListIO;
  return folderListSource({
    workspaceId: "w",
    scope: "team",
    canEdit: false,
    io,
    openMirror: async () => null,
    needed: async () => () => new Set(),
    online: () => true,
    ...(options.deviceFirst ? { deviceFirst: true } : {}),
  });
}

const paths = (list: { notes: readonly ListNote[] } | null) => list?.notes.map((note) => note.path) ?? null;

function switchOff() {
  const values = new Map([[KEEP_COMPLETE_TREE_KEY, "off"]]);
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (key: string) => values.get(key) ?? null };
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("keep the last complete list (SUPA-242 piece 2)", () => {
  test("a not-yet answer keeps the last complete list", async () => {
    const list = source([whole("bots/a.md", "bots/b.md"), notYet]);
    expect(paths(await list.load("bots", true))).toEqual(["bots/a.md", "bots/b.md"]);
    const during = await list.load("bots", true);
    expect(paths(during)).toEqual(["bots/a.md", "bots/b.md"]);
    expect(during?.complete).toBe(true);
  });

  test("a failed reload keeps the last complete list", async () => {
    const list = source([whole("bots/a.md"), new Error("network")]);
    await list.load("bots", true);
    expect(paths(await list.load("bots", true))).toEqual(["bots/a.md"]);
  });

  test("a new complete answer swaps in at once", async () => {
    const list = source([whole("bots/a.md"), notYet, whole("bots/a.md", "bots/c.md")]);
    await list.load("bots", true);
    await list.load("bots", true);
    expect(paths(await list.load("bots", true))).toEqual(["bots/a.md", "bots/c.md"]);
  });

  test("an answer whose facts lag is the server's own and is drawn", async () => {
    const lagging: FolderNotesPage = { available: true, notes: [row("bots/a.md")], missing: ["bots/new.md"], cursor: null };
    const list = source([whole("bots/a.md", "bots/b.md"), lagging]);
    await list.load("bots", true);
    const now = await list.load("bots", true);
    expect(paths(now)).toEqual(["bots/a.md"]);
    expect(now?.complete).toBe(false);
  });

  test("lists are kept per folder", async () => {
    const list = source([whole("bots/a.md"), notYet]);
    await list.load("bots", true);
    expect(paths(await list.load("people", true))).toEqual([]);
  });

  test("a refusal is never answered with the kept list", async () => {
    const list = source([whole("bots/a.md"), refusal(), notYet]);
    await list.load("bots", true);
    await expect(list.load("bots", true)).rejects.toBeInstanceOf(ConvexError);
    // And the refusal dropped it: a not-yet answer after it is not filled in from before.
    expect(paths(await list.load("bots", true))).toEqual([]);
  });

  test("with the switch off, a not-yet answer is drawn as before", async () => {
    const list = source([whole("bots/a.md"), notYet]);
    await list.load("bots", true);
    switchOff();
    const during = await list.load("bots", true);
    expect(paths(during)).toEqual([]);
    expect(during?.complete).toBe(false);
  });

  test("device-first: a not-yet answer does not replace the last complete one", async () => {
    const list = source([whole("bots/a.md"), notYet], { deviceFirst: true });
    expect(paths(await list.load("bots", true))).toEqual(["bots/a.md"]);
    // Force the next load to ask again behind the held answer, and let that answer land.
    const told: number[] = [];
    const stop = list.subscribe!(() => told.push(1));
    await list.load("bots", true, undefined);
    stop();
    expect(told).toEqual([]);
  });

  test("front notes: a failed reload keeps the last ones read", async () => {
    const card: ListNote = { path: "bots/a/about.md", properties: {}, heading: "A", lede: null };
    const list = source([], { front: [[card], new Error("restarting")] });
    expect((await list.loadFront!(["bots/a"])).map((note) => note.path)).toEqual(["bots/a/about.md"]);
    expect((await list.loadFront!(["bots/a"])).map((note) => note.path)).toEqual(["bots/a/about.md"]);
  });

  test("front notes: with the switch off, a failed reload reads the device as before", async () => {
    const card: ListNote = { path: "bots/a/about.md", properties: {}, heading: "A", lede: null };
    const list = source([], { front: [[card], new Error("restarting")] });
    await list.loadFront!(["bots/a"]);
    switchOff();
    expect(await list.loadFront!(["bots/a"])).toEqual([]);
  });
});
