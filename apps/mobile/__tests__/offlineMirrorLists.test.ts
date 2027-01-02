/**
 * The notes a folder list chooses from, read off the device's copy.
 *
 * What matters is what it must not read: a body filed at another clearance, an
 * encrypted note's envelope, or anything after the workspace was forgotten.
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { currentEpoch } from "../features/offline/epoch";
import type { CacheScope } from "../features/offline/keys";
import { NOTHING_NEEDED, forgetMirroredNote, putMirroredNotes, updateIndex } from "../features/offline/mirror";
import { SAVE_EVERY_MS, forgetMirrorLists, mirroredListNotes } from "../features/offline/mirrorLists";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

const NOW = Date.parse("2026-09-24T12:00:00Z");
const WS = "ws_one";
let store: MirrorStore;

beforeEach(() => {
  store = memoryMirrorStore();
});

async function put(
  notes: Array<{ path: string; text: string; encrypted?: boolean; etag?: string }>,
  scope: CacheScope = "private",
): Promise<void> {
  await putMirroredNotes(
    store,
    currentEpoch(),
    scope,
    WS,
    notes.map((note) => ({
      path: note.path,
      text: note.text,
      etag: note.etag ?? `e-${note.path}`,
      visibility: scope === "private" ? "private" : "team",
      inherited: scope === "private" ? "private" : "team",
      exception: false,
      readOnly: note.encrypted === true,
      ...(note.encrypted === true ? { encrypted: true } : {}),
    })),
    NOTHING_NEEDED,
    NOW,
  );
}

const paths = (source: { notes: readonly { path: string }[] } | null) =>
  (source?.notes ?? []).map((note) => note.path).sort();

describe("reading a folder's notes for a list", () => {
  test("the folder's notes, with their frontmatter as properties", async () => {
    await put([
      { path: "1-projects/a.md", text: "---\nstatus: active\ntags: [x, y]\n---\n# A" },
      { path: "1-projects/b.md", text: "# B" },
      { path: "1-projects/deep/c.md", text: "# C" },
      { path: "2-areas/d.md", text: "# D" },
      { path: "1-projects/photo.png", text: "" },
    ]);
    const source = await mirroredListNotes(store, "private", WS, "1-projects", false);
    expect(paths(source)).toEqual(["1-projects/a.md", "1-projects/b.md"]);
    const a = source!.notes.find((note) => note.path === "1-projects/a.md")!;
    expect(a.properties.status).toBe("active");
    expect(a.properties.tags).toEqual(["x", "y"]);
    expect(paths(await mirroredListNotes(store, "private", WS, "1-projects", true))).toContain(
      "1-projects/deep/c.md",
    );
  });

  test("reads exactly the clearance asked for, never a wider one", async () => {
    await put([{ path: "1-projects/secret.md", text: "# S" }], "private");
    await put([{ path: "1-projects/shared.md", text: "# T" }], "team");
    expect(paths(await mirroredListNotes(store, "team", WS, "1-projects", false))).toEqual([
      "1-projects/shared.md",
    ]);
  });

  test("an encrypted note is left out, frontmatter and all", async () => {
    await put([
      { path: "1-projects/sealed.md", text: "ENVELOPE", encrypted: true },
      { path: "1-projects/open.md", text: "# O" },
    ]);
    expect(paths(await mirroredListNotes(store, "private", WS, "1-projects", false))).toEqual([
      "1-projects/open.md",
    ]);
  });

  test("a changed note is read again at its new version", async () => {
    await put([{ path: "1-projects/a.md", text: "---\nstatus: active\n---\n" }]);
    await mirroredListNotes(store, "private", WS, "1-projects", false);
    await put([{ path: "1-projects/a.md", text: "---\nstatus: done\n---\n", etag: "e2" }]);
    const source = await mirroredListNotes(store, "private", WS, "1-projects", false);
    expect(source!.notes[0].properties.status).toBe("done");
    expect(source!.notes[0].rawEtag).toBe("e2");
  });

  test("a workspace with nothing on the device answers null, not an empty list", async () => {
    expect(await mirroredListNotes(store, "private", "ws_other", "1-projects", false)).toBeNull();
  });

  test("forgetting drops what was held", async () => {
    await put([{ path: "1-projects/a.md", text: "---\nstatus: active\n---\n" }]);
    await mirroredListNotes(store, "private", WS, "1-projects", false);
    forgetMirrorLists(WS);
    await store.forgetWorkspace(WS);
    expect(await mirroredListNotes(store, "private", WS, "1-projects", false)).toBeNull();
  });
});

describe("which notes are still on their way", () => {
  /** A note the listing names and whose body has not arrived. */
  async function listedWithoutBody(path: string, listedComplete: boolean): Promise<void> {
    await updateIndex(store, currentEpoch(), "private", WS, (index) => {
      index.entries.set(path, {
        path,
        etag: "",
        visibility: "private",
        inherited: "private",
        exception: false,
        readOnly: false,
        body: false,
        syncedAt: NOW,
      });
      index.listedComplete = listedComplete;
      return true;
    });
  }

  test("a whole listing names the notes without a body, so a page can judge its own", async () => {
    await put([{ path: "1-projects/a/overview.md", text: "---\nstatus: in progress\n---\n# A" }]);
    await listedWithoutBody("0-inbox/sessions/s1.md", true);
    const source = await mirroredListNotes(store, "private", WS, "", true);
    expect(source?.complete).toBe(false);
    expect(source?.missing).toEqual(["0-inbox/sessions/s1.md"]);
  });

  test("a partial listing names none, because what is missing is not known", async () => {
    await put([{ path: "1-projects/a/overview.md", text: "# A" }]);
    await listedWithoutBody("0-inbox/s1.md", false);
    const source = await mirroredListNotes(store, "private", WS, "", true);
    expect(source?.complete).toBe(false);
    expect(source?.missing).toBeUndefined();
  });
});

/**
 * What the lists read out of the notes is kept between launches.
 *
 * Sabotage: skipping the write in `mirroredListNotes` fails "a launch after
 * one that read the notes reads no note again"; keeping a sealed note's line
 * fails "a note sealed since is not in what is kept"; removing only the body
 * in the store's `removeBody` fails "a note forgotten here takes its title
 * off the device at once".
 */
describe("kept between launches", () => {
  /** The same store, counting the notes it is asked for. */
  function counting(): { reads: () => number } {
    let reads = 0;
    const readBody = store.readBody;
    store = {
      ...store,
      readBody: (scope, workspaceId, slot, path) => {
        if (slot === "current") reads += 1;
        return readBody(scope, workspaceId, slot, path);
      },
    };
    return { reads: () => reads };
  }

  const keptText = () => store.readBody("private", WS, "lists", "notes.json");

  test("a launch after one that read the notes reads no note again", async () => {
    await put([
      { path: "a.md", text: "---\nstatus: active\n---\n# A\n\nFirst words." },
      { path: "b.md", text: "# B" },
    ]);
    const first = await mirroredListNotes(store, "private", WS, "", true);
    forgetMirrorLists(); // what a new launch starts with: nothing in memory
    const count = counting();
    const second = await mirroredListNotes(store, "private", WS, "", true);
    expect(count.reads()).toBe(0);
    expect(second).toEqual(first);
  });

  test("a note that changed since is read again, and only that one", async () => {
    await put([
      { path: "a.md", text: "# A" },
      { path: "b.md", text: "# B" },
    ]);
    await mirroredListNotes(store, "private", WS, "", true);
    forgetMirrorLists();
    await put([{ path: "a.md", text: "# A again", etag: "e-2" }]);
    const count = counting();
    const source = await mirroredListNotes(store, "private", WS, "", true);
    expect(count.reads()).toBe(1);
    expect(source!.notes.find((note) => note.path === "a.md")!.heading).toBe("A again");
  });

  test("what is kept is filed at the clearance it was read at", async () => {
    await put([{ path: "secret.md", text: "# Secret" }], "private");
    await put([{ path: "open.md", text: "# Open" }], "team");
    await mirroredListNotes(store, "private", WS, "", true);
    await mirroredListNotes(store, "team", WS, "", true);
    expect(await store.readBody("team", WS, "lists", "notes.json")).not.toContain("Secret");
    expect(await keptText()).toContain("Secret");
  });

  test("a change is saved at most once in a while, and the next reading after that saves it", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      await put([{ path: "a.md", text: "# First" }]);
      await mirroredListNotes(store, "private", WS, "", true);
      await put([{ path: "a.md", text: "# Second", etag: "e-2" }]);
      const source = await mirroredListNotes(store, "private", WS, "", true);
      expect(source!.notes[0]!.heading).toBe("Second");
      expect(await keptText()).not.toContain("Second");
      clock.mockReturnValue(1_000_000 + SAVE_EVERY_MS);
      await mirroredListNotes(store, "private", WS, "", true);
      expect(await keptText()).toContain("Second");
    } finally {
      clock.mockRestore();
    }
  });

  test("a note sealed since is not in what is kept", async () => {
    await put([{ path: "a.md", text: "# Plain title" }]);
    await mirroredListNotes(store, "private", WS, "", true);
    expect(await keptText()).toContain("Plain title");
    await put([{ path: "a.md", text: "sealed", encrypted: true, etag: "e-2" }]);
    await mirroredListNotes(store, "private", WS, "", true);
    expect(await keptText()).not.toContain("Plain title");
  });

  test("a note forgotten here takes its title off the device at once, with no list read after", async () => {
    await put([
      { path: "a.md", text: "# Plain title\n\nFirst line." },
      { path: "b.md", text: "# B" },
    ]);
    await mirroredListNotes(store, "private", WS, "", true);
    expect(await keptText()).toContain("Plain title");
    await forgetMirroredNote(store, currentEpoch(), WS, "a.md");
    expect(await keptText()).toBeNull();
  });

  test("...and the next list read keeps the notes that are left, without reading them again", async () => {
    await put([
      { path: "a.md", text: "# Plain title" },
      { path: "b.md", text: "# B" },
    ]);
    const count = counting();
    await mirroredListNotes(store, "private", WS, "", true);
    await forgetMirroredNote(store, currentEpoch(), WS, "a.md");
    const before = count.reads();
    const source = await mirroredListNotes(store, "private", WS, "", true);
    expect(paths(source)).toEqual(["b.md"]);
    expect(count.reads()).toBe(before);
    expect(await keptText()).not.toContain("Plain title");
    expect(await keptText()).toContain('"B"');
  });

  test("forgetting the workspace removes it with the notes", async () => {
    await put([{ path: "a.md", text: "# A" }]);
    await mirroredListNotes(store, "private", WS, "", true);
    await store.forgetWorkspace(WS);
    forgetMirrorLists(WS);
    expect(await keptText()).toBeNull();
  });

  test("something unreadable where it is kept is nothing kept", async () => {
    await put([{ path: "a.md", text: "# A" }]);
    await store.writeBody(currentEpoch(), "private", WS, "lists", "notes.json", "{not json");
    const source = await mirroredListNotes(store, "private", WS, "", true);
    expect(paths(source)).toEqual(["a.md"]);
  });
});
