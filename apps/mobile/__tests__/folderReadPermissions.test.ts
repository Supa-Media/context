/**
 * SUPA-528 permission variants and mid-read revocation, driven through the real folder-read
 * layer (`folderListSource`, `pageCache`) over made-up fixtures.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { ReadCancelled } from "../features/console/files/readCancelled";
import { cachedFolder, forgetPageCache, readFolder } from "../features/console/files/folderPage/pageCache";
import { folderListSource } from "../features/offline/folderListSource";
import type { FolderNotesPage } from "../features/offline/serverLists";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import type { ListNote } from "../features/console/files/listBlock/model";
import { buildFixture, deferred, openTarget, row, sleep } from "./folderReadFixture";

afterEach(() => {
  forgetPageCache();
});

describe("folder permissions (SUPA-528)", () => {
  test.each([
    ["FORBIDDEN", "You are not a member of this context."],
    ["UNAUTHORIZED", "This grant was revoked."],
    ["denied", "You are not a member of this context."],
    ["SOMETHING_ADDED_LATER", "Not allowed."],
  ])("permission refusal %s drops the kept list, is not cached and the next open asks again", async (code, message) => {
    forgetPageCache();
    const page = (paths: string[]): FolderNotesPage => ({
      available: true,
      notes: paths.map((path) => ({ path, props: JSON.stringify({ properties: {}, heading: path }) })),
      cursor: null,
      missing: [],
    });
    const notYet: FolderNotesPage = { available: false, notes: [], cursor: null, missing: [] };
    const answers: (FolderNotesPage | Error)[] = [
      page(["projects/p/about.md", "projects/p/team.md"]),
      new ConvexError({ code, message }),
      notYet,
      page(["projects/p/about.md"]),
    ];
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => {
          const next = answers.shift();
          if (next === undefined) throw new Error("no answer queued");
          if (next instanceof Error) throw next;
          return next;
        },
        readNote: async (path) => ({
          path,
          text: `# ${path}\n`,
          etag: "e1",
          visibility: "team" as const,
          inherited: "team" as const,
          exception: false,
          readOnly: false,
        }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    expect((await source.load("projects/p", true))?.notes.map((note) => note.path)).toEqual(["projects/p/about.md", "projects/p/team.md"]);
    await expect(source.load("projects/p", true)).rejects.toBeInstanceOf(ConvexError);
    // The refusal dropped the kept complete list: a not-yet answer is not filled in from before it.
    expect((await source.load("projects/p", true))?.notes ?? []).toEqual([]);
    // A permitted reader afterwards gets the fresh listing, not the refused one.
    expect((await source.load("projects/p", true))?.notes.map((note) => note.path)).toEqual(["projects/p/about.md"]);
  });

  test.each(["STORAGE_NOT_CONNECTED", "STORAGE_UNUSABLE"])("outage %s is not a refusal and keeps the last complete list", async (code) => {
    forgetPageCache();
    const page = (paths: string[]): FolderNotesPage => ({
      available: true,
      notes: paths.map((path) => ({ path, props: JSON.stringify({ properties: {}, heading: path }) })),
      cursor: null,
      missing: [],
    });
    const answers: (FolderNotesPage | Error)[] = [page(["bots/team/bot.md"]), new ConvexError({ code, message: "storage unavailable" })];
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => {
          const next = answers.shift();
          if (next === undefined) throw new Error("no answer queued");
          if (next instanceof Error) throw next;
          return next;
        },
        readNote: async (path) => ({
          path,
          text: `# ${path}\n`,
          etag: "e1",
          visibility: "team" as const,
          inherited: "team" as const,
          exception: false,
          readOnly: false,
        }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    await source.load("bots/team", true);
    const held = await source.load("bots/team", true);
    expect(held?.notes.map((note) => note.path)).toEqual(["bots/team/bot.md"]);
  });

  const variants: readonly { scope: "team" | "owner"; device: "mobile" | "desktop" }[] = [
    { scope: "team", device: "mobile" },
    { scope: "team", device: "desktop" },
    { scope: "owner", device: "mobile" },
    { scope: "owner", device: "desktop" },
  ];
  test.each(variants)("permission variant $scope on $device: all permitted rows, no withheld path shown", async ({ scope, device }) => {
    const fixture = buildFixture(false);
    const target = "projects/project-0";
    const withheld = (note: ListNote) => note.path === `${target}/plan.md` || note.path === `${target}/tasks/t1.md`;
    const visible = (note: ListNote) => scope === "owner" || !withheld(note);
    const expected = fixture.notes.filter(visible).map(note => note.path).filter(path => path.startsWith(target + "/")).sort();
    const candidate = await openTarget(fixture, 12, target, device, visible);
    expect(candidate.paths).toEqual(expected);
    expect(candidate.complete).toBe(true);
    expect(candidate.settled).toBe(true);
    expect(candidate.paths).toContain(`${target}/about.md`);
    expect(candidate.paths).toContain(`${target}/tasks/about.md`);
    if (scope === "team") {
      expect(candidate.paths).not.toContain(`${target}/plan.md`);
      expect(candidate.paths).not.toContain(`${target}/tasks/t1.md`);
    } else {
      expect(candidate.paths).toContain(`${target}/plan.md`);
      expect(candidate.paths).toContain(`${target}/tasks/t1.md`);
    }
  });

  test("mid-read revocation: a late pre-revocation answer is dropped and the refused fresh read is not cached", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    let phase: "ok" | "revoked" | "restored" = "ok";
    let targetCalls = 0;
    const firstGate = deferred<void>();
    const listing = (folder: string): FolderNotesPage => {
      const prefix = folder === "" ? "" : `${folder}/`;
      const rows = fixture.notes.filter((note) => note.path.startsWith(prefix)).map(row);
      return { available: true, notes: rows, cursor: null, missing: [] };
    };
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (folder, _subfolders, _cursor) => {
          if (folder === fixture.target) {
            targetCalls += 1;
            if (targetCalls === 1) {
              // Permitted when it started: its answer was already on the wire when access was revoked.
              await firstGate.promise;
              return listing(folder);
            }
            if (phase === "revoked") throw new ConvexError({ code: "FORBIDDEN", message: "You no longer have access." });
          }
          return listing(folder);
        },
        readNote: async (path) => ({
          path,
          text: `# ${path}\n`,
          etag: "e1",
          visibility: "team" as const,
          inherited: "team" as const,
          exception: false,
          readOnly: false,
        }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    const stop = source.subscribe?.(() => {});
    const first = readFolder(source, fixture.target, false);
    await sleep(0);
    expect(targetCalls).toBe(1);
    phase = "revoked";
    announceBucketWrite({ workspaceId: "ws-test", path: `${fixture.target}/plan.md` });
    const fresh = readFolder(source, fixture.target, true);
    await expect(fresh).rejects.toBeInstanceOf(ConvexError);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
    expect(targetCalls).toBe(2);
    firstGate.resolve();
    await first;
    // The late old answer resolved, but the newer read had already been started: it files nothing.
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
    phase = "restored";
    const again = await readFolder(source, fixture.target, false);
    expect(again.complete).toBe(true);
    expect(cachedFolder(source, fixture.target)?.notes.map((note) => note.path)).toContain(`${fixture.target}/about.md`);
    stop?.();
  });

  test("mid-read revocation: after forgetting the session a late answer files nothing", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const gate = deferred<void>();
    let targetCalls = 0;
    const listing = (folder: string): FolderNotesPage => {
      const prefix = folder === "" ? "" : `${folder}/`;
      const rows = fixture.notes.filter((note) => note.path.startsWith(prefix)).map(row);
      return { available: true, notes: rows, cursor: null, missing: [] };
    };
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (folder) => {
          if (folder === fixture.target) {
            targetCalls += 1;
            await gate.promise;
          }
          return listing(folder);
        },
        readNote: async (path) => ({
          path,
          text: `# ${path}\n`,
          etag: "e1",
          visibility: "team" as const,
          inherited: "team" as const,
          exception: false,
          readOnly: false,
        }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    const controller = new AbortController();
    const open = readFolder(source, fixture.target, false, { signal: controller.signal });
    const pending = readFolder(source, fixture.target);
    await sleep(0);
    expect(targetCalls).toBe(1);
    forgetPageCache();
    controller.abort();
    await expect(open).rejects.toBeInstanceOf(ReadCancelled);
    gate.resolve();
    await pending;
    await sleep(0);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
  });

});
