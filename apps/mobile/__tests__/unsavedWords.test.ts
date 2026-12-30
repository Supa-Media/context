/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing, OpenNote } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * WORDS WHOSE SAVE FAILED AFTER THEIR NOTE WAS LEFT (`useUnsavedWords.ts`).
 *
 * They used to be reported above the next note ("Some of what you typed in … could not be saved."), and from a rename
 * they were gone as well (Dev2, 2026-12-30). Now they are kept and saved again by the app, and a line asks only when
 * that isn't working. The real browser is mounted over a server held in a map, which refuses a stale version as the real
 * one does.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { QUIET_TRIES, RETRY_WAITS_MS } from "../features/console/files/fileBrowser/useUnsavedWords";
import { endSession } from "../features/offline/epoch";

const FOLDER = "1-projects";
const NOTE = `${FOLDER}/plan.md`;
const OTHER = `${FOLDER}/other.md`;
const RENAMED = `${FOLDER}/Launch.md`;
const MINE = "# plan\n\nmy words\n";

const down = () => new ConvexError({ code: "STORAGE_FAILED", message: "Your bucket did not complete that request. Try again." });

let files: Map<string, { text: string; version: number }>;
let writes: { workspaceId: string; path: string; text: string }[];
let trashed: string[];
let failWrites: () => Error | null;
let browser: FileBrowser;
let unmount: () => void;
let open: (workspaceId: string) => Promise<void>;

const fn = (name: string) => `functions/files:${name}`;
// A note keeps its version when it is moved, as on the server.
const etag = (path: string) => `v${files.get(path)!.version}`;

function mount(): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  let workspaceId = "w1";
  function Probe() {
    browser = useFileBrowser({ workspaceId, tier: "private", canEdit: true });
    return null;
  }
  const render = () => act(() => root.render(createElement(Probe)));
  render();
  open = async (next) => {
    workspaceId = next;
    render();
    await settle();
  };
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) {
    await act(async () => {
      for (let n = 0; n < 12; n += 1) await Promise.resolve();
      jest.advanceTimersByTime(0);
    });
  }
}
async function wait(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
  await settle();
}
async function select(path: string) {
  await act(async () => void browser.select(path));
  await settle();
  await wait(1_000);
}
async function type(text: string) {
  await act(async () => browser.setDraft(text));
  await settle();
}
/** Type in the note and go to another one, whose save of the first is then answered by `failWrites`. */
async function typeAndLeave() {
  await select(NOTE);
  await type(MINE);
  await select(OTHER);
}
const online = (now: boolean) => act(() => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => now });
  window.dispatchEvent(new Event(now ? "online" : "offline"));
});
const lines = () => browser.toasts.map((line) => line.message);

beforeEach(async () => {
  jest.useFakeTimers();
  window.localStorage.clear();
  files = new Map([[NOTE, { text: "# plan\n", version: 1 }], [OTHER, { text: "# other\n", version: 1 }]]);
  writes = [];
  trashed = [];
  failWrites = () => null;
  actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const row = (kind: string, at: string) => ({ kind, path: at, name: at.split("/").pop()!, visibility: "private", inherited: "private", exception: false, readOnly: false });
    const entries = path === "" ? [row("folder", FOLDER)] : [...files.keys()].map((at) => row("file", at));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const stored = files.get(path);
    if (stored === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    return { path, text: stored.text, etag: etag(path), visibility: "private", inherited: "private", exception: false, readOnly: false } as OpenNote;
  };
  actions[fn("writeNote")] = async (args: never) => {
    const write = args as { workspaceId: string; path: string; text: string; expectedEtag?: string };
    writes.push(write);
    const failure = failWrites();
    if (failure !== null) throw failure;
    const held = files.has(write.path) ? etag(write.path) : undefined;
    if (write.expectedEtag !== held) {
      throw new ConvexError({ code: "CONFLICT", message: "Someone else wrote this note.", currentEtag: held });
    }
    files.set(write.path, { text: write.text, version: (files.get(write.path)?.version ?? 0) + 1 });
    return { path: write.path, etag: etag(write.path), conflictCheck: "conditional" };
  };
  const relocate = (from: string, to: string) => {
    for (const [path, note] of [...files]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      files.delete(path);
      files.set(to + path.slice(from.length), note);
    }
  };
  actions[fn("moveEntry")] = async (args: never) => {
    const { from, to } = args as { from: string; to: string };
    relocate(from, to);
    return { path: to };
  };
  actions[fn("trashEntry")] = async (args: never) => {
    const { path } = args as { path: string };
    trashed.push(path);
    relocate(path, `trash/${path}`);
    return { to: `trash/${path}` };
  };
  actions[fn("archiveEntry")] = async (args: never) => {
    const { path } = args as { path: string };
    relocate(path, `archive/${path}`);
    return { to: `archive/${path}` };
  };
  mount();
  await settle();
  await act(async () => browser.toggleFolder(FOLDER));
  await settle();
});

afterEach(() => {
  unmount();
  jest.useRealTimers();
});

describe("a save that failed for a note already left", () => {
  test("goes again by itself, and nothing is said", async () => {
    failWrites = down;
    await typeAndLeave();
    expect(writes).toHaveLength(1);
    expect([browser.notice, lines()]).toEqual([null, []]);

    failWrites = () => null;
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe(MINE);
    expect([browser.notice, lines()]).toEqual([null, []]);
    // And that was the end of it.
    await wait(RETRY_WAITS_MS[4] * 2);
    expect(writes).toHaveLength(2);
  });

  test("asks for the person only when that keeps failing, and stays until the words are in", async () => {
    failWrites = down;
    await typeAndLeave();
    for (let tries = 0; tries < QUIET_TRIES; tries += 1) {
      expect(lines()).toEqual([]);
      await wait(RETRY_WAITS_MS[tries]!);
    }
    expect(browser.toasts).toMatchObject([{ message: "Unsaved words in plan", action: "Open note", icon: "bang", stays: true }]);
    // Still trying: the line goes by itself when the server is back.
    failWrites = () => null;
    await wait(RETRY_WAITS_MS[3]);
    expect(files.get(NOTE)!.text).toBe(MINE);
    expect(lines()).toEqual([]);
  });

  test("Open note puts the words back, and the line goes", async () => {
    failWrites = down;
    await typeAndLeave();
    for (const ms of RETRY_WAITS_MS.slice(0, QUIET_TRIES)) await wait(ms);
    failWrites = () => null;
    await act(async () => browser.toasts[0]!.undo!());
    await settle();
    await wait(1_000);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe(MINE);
    expect(lines()).toEqual([]);
  });

  test("never goes over somebody else's newer words: the person is asked at once", async () => {
    failWrites = () => {
      files.set(NOTE, { text: "# plan\n\ntheirs\n", version: 2 });
      failWrites = () => null;
      return down();
    };
    await typeAndLeave();
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe("# plan\n\ntheirs\n");
    expect(lines()).toEqual(["Unsaved words in plan"]);
    const tried = writes.length;
    await wait(RETRY_WAITS_MS[4] * 2);
    expect(writes).toHaveLength(tried);

    await act(async () => browser.toasts[0]!.undo!());
    await settle();
    await wait(1_000);
    expect(browser.editor).toMatchObject({ path: NOTE, draft: MINE, status: "conflict" });
    expect(lines()).toEqual([]);
  });

  test("a line about something newer takes its place, and gives it back", async () => {
    failWrites = down;
    await typeAndLeave();
    for (const ms of RETRY_WAITS_MS.slice(0, QUIET_TRIES)) await wait(ms);
    act(() => browser.say("Copied"));
    expect(lines()).toEqual(["Copied"]);
    act(() => browser.dismissToast(browser.toasts[0]!.id));
    expect(lines()).toEqual(["Unsaved words in plan"]);
    // Nor does a dismissal take it down.
    act(() => browser.dismissToast(browser.toasts[0]!.id));
    expect(lines()).toEqual(["Unsaved words in plan"]);
  });

  test("is found again after a reload", async () => {
    failWrites = down;
    await typeAndLeave();
    await wait(1_000);
    unmount();
    failWrites = () => null;
    mount();
    await settle();
    expect(files.get(NOTE)!.text).toBe("# plan\n");
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe(MINE);
  });

  test("belongs to its own workspace", async () => {
    failWrites = down;
    await typeAndLeave();
    await wait(1_000);
    await open("w2");
    writes = [];
    await wait(RETRY_WAITS_MS[4]);
    expect(writes).toEqual([]);
    expect(lines()).toEqual([]);

    failWrites = () => null;
    await open("w1");
    await wait(RETRY_WAITS_MS[0]);
    expect(writes).toMatchObject([{ workspaceId: "w1", path: NOTE, text: MINE }]);
  });

  test("a save refused after the workspace was changed keeps its words with the workspace they are from", async () => {
    let refuse!: () => void;
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
    await select(NOTE);
    await type(MINE);
    await act(async () => void browser.flushAutosave());
    await open("w2");
    await act(async () => refuse());
    await settle();
    await wait(1_000);
    const kept = Object.keys(window.localStorage).filter((key) => (window.localStorage.getItem(key) ?? "").includes("my words"));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.filter((key) => key.includes("w2"))).toEqual([]);
    expect(lines()).toEqual([]);
    actions[fn("writeNote")] = async (args: never) => (files.set(NOTE, { text: (args as { text: string }).text, version: 2 }), { path: NOTE, etag: etag(NOTE) });
    await open("w1");
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe(MINE);
  });
});

describe("words typed while a note is renamed, and left before it lands", () => {
  const rename = async (moved: () => Promise<unknown>) => {
    let land!: () => void;
    const move = actions[fn("moveEntry")]!;
    actions[fn("moveEntry")] = (args: never) => new Promise((resolve) => { land = () => void moved().then(() => move(args)).then(resolve); });
    await select(NOTE);
    await type(MINE);
    await act(async () => browser.rename(NOTE, "Launch"));
    await select(OTHER);
    await act(async () => land());
    await settle();
  };

  test("are kept when they can't be written, and written when they can", async () => {
    const readNote = actions[fn("readNote")]!;
    await rename(async () => {
      actions[fn("readNote")] = async () => { throw down(); };
    });
    expect(files.get(RENAMED)!.text).toBe("# plan\n");
    expect([browser.notice, lines().filter((line) => /words/.test(line))]).toEqual([null, []]);
    actions[fn("readNote")] = readNote;
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(RENAMED)!.text).toBe(MINE);
  });

  test("are not written over a note somebody has changed since", async () => {
    const readNote = actions[fn("readNote")]!;
    await rename(async () => {
      actions[fn("readNote")] = async () => { throw down(); };
    });
    actions[fn("readNote")] = readNote;
    files.set(RENAMED, { text: "# plan\n\ntheirs\n", version: 5 });
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(RENAMED)!.text).toBe("# plan\n\ntheirs\n");
    await wait(8_000);
    act(() => browser.toasts.forEach((line) => browser.dismissToast(line.id)));
    expect(lines()).toEqual(["Unsaved words in Launch"]);
  });
});

test("a save that fails while its note is renamed on screen says nothing of a note that is gone", async () => {
  let refuse!: () => void;
  const write = actions[fn("writeNote")]!;
  actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
  await select(NOTE);
  await type(MINE);
  await act(async () => void browser.flushAutosave());
  await act(async () => browser.rename(NOTE, "Launch"));
  await settle();
  actions[fn("writeNote")] = write;
  await act(async () => refuse());
  await settle();
  for (const ms of RETRY_WAITS_MS) await wait(ms);
  // Still on screen, so the page itself saves them, under the name the note has now.
  expect(browser.editor).toMatchObject({ path: RENAMED, draft: MINE, status: "saved" });
  expect(files.get(RENAMED)!.text).toBe(MINE);
  expect(lines().filter((line) => /words/.test(line))).toEqual([]);
  expect(files.has(NOTE)).toBe(false);
});

test("refused for the name it had, a renamed note is not said to be somebody else's", async () => {
  let refuse!: () => void;
  const write = actions[fn("writeNote")]!;
  actions[fn("writeNote")] = () => new Promise((_, reject) => {
    refuse = () => reject(new ConvexError({ code: "CONFLICT", message: "This note was deleted somewhere else.", currentEtag: "gone" }));
  });
  await select(NOTE);
  await type(MINE);
  await act(async () => void browser.flushAutosave());
  await act(async () => browser.rename(NOTE, "Launch"));
  await settle();
  actions[fn("writeNote")] = write;
  await act(async () => refuse());
  await settle();
  await wait(5_000);
  expect(browser.editor).toMatchObject({ path: RENAMED, draft: MINE, status: "saved" });
  expect(files.get(RENAMED)!.text).toBe(MINE);
});

test("a note whose last words can't be saved is not put in the trash without them", async () => {
  await select(NOTE);
  await type(MINE);
  failWrites = down;
  await act(async () => browser.destroy(NOTE));
  await settle();
  await wait(1_000);
  expect(trashed).toEqual([]);
  expect(lines()).toEqual(["Couldn't move plan to trash"]);
  expect(browser.editor).toMatchObject({ path: NOTE, draft: MINE });

  failWrites = () => null;
  await act(async () => browser.destroy(NOTE));
  await settle();
  expect(files.get(`trash/${NOTE}`)!.text).toBe(MINE);
  expect(trashed).toEqual([NOTE]);
});

/** What three reviewers broke in the first version of this, 2026-12-30. */
describe("words kept for a note that then goes somewhere", () => {
  /** Asked for, once whatever is being said over it has had its time. */
  const words = () => {
    for (const line of browser.toasts) act(() => browser.dismissToast(line.id));
    for (const line of browser.toasts) act(() => browser.dismissToast(line.id));
    return lines();
  };
  const everyWait = async () => { for (const ms of RETRY_WAITS_MS) await wait(ms); };
  const leaveUnsaved = async () => {
    failWrites = down;
    await typeAndLeave();
    failWrites = () => null;
  };

  test.each([
    ["renamed", () => browser.rename(NOTE, "Launch"), RENAMED],
    ["moved", () => browser.move(NOTE, ""), "plan.md"],
    ["renamed with its folder", () => browser.rename(FOLDER, "Work"), "Work/plan.md"],
    ["archived", () => browser.archive(NOTE), `archive/${NOTE}`],
  ] as [string, () => void, string][])("go with it when it is %s", async (_, act_, to) => {
    await leaveUnsaved();
    await act(async () => void act_());
    await settle();
    await everyWait();
    expect(files.get(to)!.text).toBe(MINE);
    expect(files.has(NOTE)).toBe(false);
    expect(words()).toEqual([]);
  });

  test("wait while the server is still moving it", async () => {
    await leaveUnsaved();
    let land!: () => void;
    const move = actions[fn("moveEntry")]!;
    actions[fn("moveEntry")] = (args: never) => new Promise((resolve) => { land = () => void move(args).then(resolve); });
    await act(async () => browser.rename(NOTE, "Launch"));
    await wait(RETRY_WAITS_MS[0] * 2);
    expect(writes).toHaveLength(1);
    await act(async () => land());
    await settle();
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(RENAMED)!.text).toBe(MINE);
    expect(words()).toEqual([]);
  });

  test("go into it before the trash, and nothing is asked afterwards or after a reload", async () => {
    await leaveUnsaved();
    await act(async () => browser.destroy(NOTE));
    await settle();
    expect(files.get(`trash/${NOTE}`)!.text).toBe(MINE);
    await everyWait();
    unmount();
    mount();
    await settle();
    await everyWait();
    expect(files.has(NOTE)).toBe(false);
    expect(words()).toEqual([]);
  });

  test("go into it before the trash when only its version has moved on", async () => {
    await leaveUnsaved();
    files.set(NOTE, { ...files.get(NOTE)!, version: 7 });
    await act(async () => browser.destroy(NOTE));
    await settle();
    expect(files.get(`trash/${NOTE}`)!.text).toBe(MINE);
  });

  test("going into the trash leaves the words of the workspace opened meanwhile alone", async () => {
    await leaveUnsaved();
    let land!: () => void;
    const write = actions[fn("writeNote")]!;
    actions[fn("writeNote")] = (args: never) => new Promise((resolve) => { land = () => void write(args).then(resolve); });
    await act(async () => browser.destroy(NOTE));
    await settle();
    actions[fn("writeNote")] = write;
    const first = land;
    failWrites = down;
    await open("w2");
    await act(async () => browser.toggleFolder(FOLDER));
    await select(NOTE);
    await type("# plan\n\nw2 words\n");
    await select(OTHER);
    failWrites = () => null;
    await act(async () => first());
    await settle();
    await wait(1_000);
    expect(JSON.stringify({ ...window.localStorage })).toContain("w2 words");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("my words");
  });

  test("come back with a note put back from the trash", async () => {
    await leaveUnsaved();
    files.set(NOTE, { text: "# plan\n\ntheirs\n", version: 7 });
    actions[fn("restoreTrashEntry")] = async (args: never) => {
      const { from, to } = args as { from: string; to: string };
      files.set(to, files.get(from)!);
      files.delete(from);
      return { path: to };
    };
    await act(async () => browser.destroy(NOTE));
    await settle();
    const undo = browser.toasts.find((line) => line.undo !== undefined);
    await act(async () => void undo!.undo!());
    await settle();
    await everyWait();
    expect(files.get(NOTE)!.text).toBe("# plan\n\ntheirs\n");
    expect(words()).toEqual(["Unsaved words in plan"]);
  });

  test("renamed and then deleted before they were saved again, it takes them along", async () => {
    await leaveUnsaved();
    await act(async () => browser.rename(NOTE, "Launch"));
    await settle();
    await act(async () => browser.destroy(RENAMED));
    await settle();
    expect(files.get(`trash/${RENAMED}`)!.text).toBe(MINE);
  });

  test("are not taken for a deleted note's whose name it is given", async () => {
    files.set(RENAMED, { text: "# old\n", version: 3 });
    await leaveUnsaved();
    await act(async () => browser.destroy(RENAMED));
    files.delete(`trash/${RENAMED}`);
    await settle();
    await wait(1_000);
    failWrites = down;
    await act(async () => browser.rename(NOTE, "Launch"));
    await settle();
    await wait(1_000);
    expect(JSON.stringify({ ...window.localStorage })).toContain("my words");
    failWrites = () => null;
    await everyWait();
    expect(files.get(RENAMED)!.text).toBe(MINE);
  });

  /** Words wait for `NOTE`, and somebody else moves it before they are tried again. */
  const AT = `${FOLDER}/moved.md`;
  const movedByOthers = async (to = AT) => {
    await leaveUnsaved();
    files.set(to, files.get(NOTE)!);
    files.delete(NOTE);
    const read = actions[fn("readNote")]!;
    actions[fn("readNote")] = (args: never) => {
      const { path } = args as { path: string };
      return read({ ...(args as object), path: path === NOTE && !files.has(NOTE) ? to : path } as never);
    };
  };
  const seconds = async (count: number) => { for (let n = 0; n < count; n += 5) await wait(5_000); };
  const onDevice = () => JSON.stringify({ ...window.localStorage });

  test("of a note somebody else moved are asked for, and Open note shows them there", async () => {
    await movedByOthers();
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(AT)!.text).toBe("# plan\n");
    expect(words()).toEqual(["Unsaved words in plan"]);
    await act(async () => browser.toasts.find((line) => line.action === "Open note")!.undo!());
    await settle();
    await wait(1_000);
    expect(browser.editor).toMatchObject({ path: AT, draft: MINE });
    expect(words()).toEqual([]);
    unmount();
    mount();
    await settle();
    await seconds(60);
    expect(onDevice()).toContain("my words");
    await act(async () => browser.toggleFolder(FOLDER));
    await select(AT);
    expect(browser.editor.draft).toBe(MINE);
  });

  const OUT = "2-areas/moved.md";
  const openThem = async () => {
    await act(async () => browser.toasts.find((line) => line.action === "Open note")!.undo!());
    await settle();
    await wait(1_000);
  };

  test.each([
    ["renamed", "asked", async () => browser.rename(FOLDER, "Work")],
    ["renamed", "not asked yet", async () => browser.rename(FOLDER, "Work")],
    ["deleted", "asked", async () => browser.destroy(FOLDER)],
    ["deleted", "not asked yet", async () => browser.destroy(FOLDER)],
  ])("of a note somebody else took out of a folder outlive the folder being %s (%s)", async (_, asked, change) => {
    await movedByOthers(OUT);
    if (asked === "asked") await wait(RETRY_WAITS_MS[0]);
    await act(async () => change());
    await settle();
    expect(files.has(OTHER)).toBe(false);
    if (asked === "asked") expect(words()).toEqual(["Unsaved words in plan"]);
    await everyWait();
    expect(files.get(OUT)!.text).toBe("# plan\n");
    expect(words()).toEqual(["Unsaved words in plan"]);
    await openThem();
    expect(browser.editor).toMatchObject({ path: OUT, draft: MINE });
    expect(words()).toEqual([]);
  });

  test("of a note taken out of a folder that is then renamed and deleted are still asked for", async () => {
    await movedByOthers(OUT);
    await act(async () => browser.rename(FOLDER, "Work"));
    await settle();
    await act(async () => browser.destroy("Work"));
    await settle();
    await everyWait();
    expect(words()).toEqual(["Unsaved words in plan"]);
    await openThem();
    expect(browser.editor).toMatchObject({ path: OUT, draft: MINE });
  });

  test("of a note somebody else took out of a folder outlive the folder being deleted offline", async () => {
    await movedByOthers(OUT);
    await wait(RETRY_WAITS_MS[0]);
    online(false);
    await act(async () => browser.destroy(FOLDER));
    await settle();
    online(true);
    await settle();
    await everyWait();
    expect(files.has(OTHER)).toBe(false);
    expect(words()).toEqual(["Unsaved words in plan"]);
    await openThem();
    expect(browser.editor).toMatchObject({ path: OUT, draft: MINE });
  });

  test.each([[false], [true]])("go with their folder, renamed before they were saved again (after a reload: %s)", async (reload) => {
    await leaveUnsaved();
    if (reload) {
      unmount();
      mount();
      await settle();
    }
    await act(async () => browser.rename(FOLDER, "Work"));
    await settle();
    await everyWait();
    expect(files.get("Work/plan.md")!.text).toBe(MINE);
    expect(words()).toEqual([]);
  });

  test("of a note somebody else moved and locked stop being asked for once it is opened", async () => {
    await movedByOthers();
    await wait(RETRY_WAITS_MS[0]);
    const read = actions[fn("readNote")]!;
    actions[fn("readNote")] = async (args: never) => ({ ...(await read(args) as object), encrypted: true });
    await openThem();
    expect(browser.editor).toMatchObject({ path: AT, encrypted: true });
    expect(words()).toEqual([]);
  });

  test("of a note somebody else moved are neither lost to typing there nor put over it", async () => {
    await movedByOthers();
    await select(AT);
    await type("# plan\n\ntyped since\n");
    failWrites = down;
    await select(OTHER);
    await seconds(60);
    expect(onDevice()).toContain("typed since");
    expect(onDevice()).toContain("my words");
    failWrites = () => null;
    await seconds(150);
    expect(files.get(AT)!.text).toBe("# plan\n\ntyped since\n");
    expect(words()).toEqual(["Unsaved words in plan"]);
    await act(async () => browser.toasts.find((line) => line.action === "Open note")!.undo!());
    await settle();
    expect(browser.editor.draft).toBe(MINE);
  });

  test.each([["just before", false], ["during", true]])("typed %s a rename to the name others wait under, new words stay", async (_, during) => {
    files.set(`${FOLDER}/third.md`, { text: "# third\n", version: 1 });
    await movedByOthers();
    // The list is read again once anything in it changes.
    await act(async () => browser.rename(`${FOLDER}/third.md`, "fourth"));
    await wait(1_000);
    await select(AT);
    await seconds(20);
    const since = "# plan\n\ntyped since\n";
    if (!during) await type(since);
    let land!: () => void;
    const move = actions[fn("moveEntry")]!;
    actions[fn("moveEntry")] = (args: never) => new Promise((resolve, reject) => { land = () => void move(args).then(resolve, reject); });
    await act(async () => browser.rename(AT, "plan"));
    if (during) await type(since);
    await act(async () => land());
    await settle();
    await seconds(20);
    expect(browser.editor).toMatchObject({ path: NOTE, draft: since });
    expect(files.get(NOTE)!.text).toBe(since);
  });

  test("are not written over by another note's, given the name they wait under", async () => {
    files.set(`${FOLDER}/third.md`, { text: "# third\n", version: 1 });
    await leaveUnsaved();
    failWrites = down;
    await select(OTHER);
    await type("# other\n\nother words\n");
    await select(`${FOLDER}/third.md`);
    files.delete(NOTE);
    // The list is read again once anything in it changes.
    await act(async () => browser.rename(`${FOLDER}/third.md`, "fourth"));
    await wait(1_000);
    await act(async () => browser.rename(OTHER, "plan"));
    await seconds(5);
    expect(files.has(NOTE)).toBe(true);
    expect(onDevice()).toContain("my words");
    expect(onDevice()).toContain("other words");
  });

  test("don't ask for a deleted note whose words had nowhere to go", async () => {
    await leaveUnsaved();
    files.set(NOTE, { text: "# plan\n\ntheirs\n", version: 7 });
    await act(async () => browser.destroy(NOTE));
    await settle();
    expect(trashed).toEqual([NOTE]);
    await wait(1_000);
    unmount();
    mount();
    await settle();
    await everyWait();
    expect(words()).toEqual([]);
    // They are still that note's draft here, should it come back.
    expect(JSON.stringify({ ...window.localStorage })).toContain("my words");
  });

  test("a new note archived before its words went in is not made again at its old name", async () => {
    await act(async () => void browser.createNote(FOLDER, "untitled"));
    await settle();
    const made = browser.editor.path!;
    await type("# untitled\n\nfirst words\n");
    failWrites = down;
    await select(OTHER);
    failWrites = () => null;
    await act(async () => void browser.archiveMany([made, OTHER]));
    await settle();
    await everyWait();
    expect([...files.keys()].filter((path) => path === made)).toEqual([]);
    expect(words()).toEqual([]);
  });

  test.each([
    ["renamed", false], ["renamed", true], ["renamed and deleted", false], ["renamed and deleted", true],
  ])("a new note's first words are saved when its folder is %s before they went in (after a reload: %s)", async (then, reload) => {
    failWrites = down;
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle();
    const made = browser.editor.path!;
    await type("# untitled\n\nfirst words\n");
    await select(OTHER);
    expect(files.has(made)).toBe(false);
    if (reload) {
      unmount();
      mount();
      await settle();
    }
    failWrites = () => null;
    await act(async () => browser.rename(FOLDER, "Work"));
    await settle();
    if (then !== "renamed") {
      await act(async () => browser.destroy("Work"));
      await settle();
    }
    await everyWait();
    const at = made.replace(FOLDER, then === "renamed" ? "Work" : "trash/Work");
    expect(files.get(at)?.text).toContain("first words");
    expect(words()).toEqual([]);
  });

  test("a new note's first words are saved when they are refused after its folder was renamed", async () => {
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle();
    const made = browser.editor.path!;
    await type("# untitled\n\nfirst words\n");
    const refuse: (() => void)[] = [];
    const write = actions[fn("writeNote")]!;
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse.push(() => reject(down())); });
    await select(OTHER);
    expect(refuse).toHaveLength(1);
    actions[fn("writeNote")] = write;
    await act(async () => browser.rename(FOLDER, "Work"));
    await settle();
    await act(async () => refuse[0]!());
    await settle();
    await everyWait();
    expect(files.get(made.replace(FOLDER, "Work"))?.text).toContain("first words");
    expect(words()).toEqual([]);
  });

  test("of a note somebody else moved, refused after its old folder was renamed, are still shown there", async () => {
    await select(NOTE);
    await type(MINE);
    let refuse!: () => void;
    const write = actions[fn("writeNote")]!;
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
    await select(OTHER);
    actions[fn("writeNote")] = write;
    files.set(OUT, files.get(NOTE)!);
    files.delete(NOTE);
    const read = actions[fn("readNote")]!;
    actions[fn("readNote")] = (args: never) => {
      const { path } = args as { path: string };
      return read({ ...(args as object), path: path === NOTE ? OUT : path } as never);
    };
    await act(async () => browser.rename(FOLDER, "Work"));
    await settle();
    await act(async () => refuse());
    await settle();
    await everyWait();
    expect(words()).toEqual(["Unsaved words in plan"]);
    await openThem();
    expect(browser.editor).toMatchObject({ path: OUT, draft: MINE });
  });

  test("a save answered after its note went to the trash says nothing", async () => {
    let refuse!: () => void;
    const write = actions[fn("writeNote")]!;
    await select(NOTE);
    await type(MINE);
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
    await act(async () => void browser.flushAutosave());
    actions[fn("writeNote")] = write;
    await act(async () => browser.destroy(NOTE));
    await settle();
    expect(files.get(`trash/${NOTE}`)!.text).toBe(MINE);
    await act(async () => refuse());
    await settle();
    await everyWait();
    expect(words()).toEqual([]);
    expect(files.has(NOTE)).toBe(false);
  });
});

test("a save that landed with its answer lost is not called unsaved", async () => {
  const write = actions[fn("writeNote")]!;
  actions[fn("writeNote")] = async (args: never) => {
    actions[fn("writeNote")] = write;
    await write(args);
    throw down();
  };
  await typeAndLeave();
  for (const ms of RETRY_WAITS_MS) await wait(ms);
  expect(files.get(NOTE)!).toEqual({ text: MINE, version: 2 });
  expect(lines()).toEqual([]);
});

test("a version that moved on without its words changing is nobody else's work", async () => {
  failWrites = down;
  await typeAndLeave();
  failWrites = () => null;
  files.set(NOTE, { text: "# plan\n", version: 9 });
  for (const ms of RETRY_WAITS_MS.slice(0, 2)) await wait(ms);
  expect(files.get(NOTE)!.text).toBe(MINE);
  expect(lines()).toEqual([]);
});

test("back online, they go at once", async () => {
  failWrites = down;
  await typeAndLeave();
  online(false);
  await wait(RETRY_WAITS_MS[4]);
  expect(writes).toHaveLength(1);
  failWrites = () => null;
  online(true);
  await settle();
  expect(files.get(NOTE)!.text).toBe(MINE);
});

test("deleted offline, the note goes to the trash with them", async () => {
  failWrites = down;
  await typeAndLeave();
  online(false);
  await settle();
  await act(async () => browser.destroy(NOTE));
  await settle();
  failWrites = () => null;
  online(true);
  await settle();
  await wait(5_000);
  expect(trashed).toEqual([NOTE]);
  expect(files.get(`trash/${NOTE}`)!.text).toBe(MINE);
});

test("a delete that meets its own autosave landing goes ahead", async () => {
  const read = actions[fn("readNote")]!;
  await select(NOTE);
  await type(MINE);
  actions[fn("readNote")] = async (args: never) => {
    const answer = await read(args);
    actions[fn("readNote")] = read;
    files.set(NOTE, { text: MINE, version: 2 });
    return answer;
  };
  await act(async () => browser.destroy(NOTE));
  await settle();
  expect(trashed).toEqual([NOTE]);
});

test("opened to look at and left again, the words are saved", async () => {
  failWrites = down;
  await typeAndLeave();
  await wait(1_000);
  await select(NOTE);
  expect(browser.editor.draft).toBe(MINE);
  failWrites = () => null;
  await select(OTHER);
  await wait(1_000);
  expect(files.get(NOTE)!.text).toBe(MINE);
});

test("typing newer than the save that failed is what is kept", async () => {
  let refuse!: () => void;
  const write = actions[fn("writeNote")]!;
  await select(NOTE);
  await type("# plan\n\nmy");
  actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
  await act(async () => void browser.flushAutosave());
  await type(MINE);
  await select(OTHER);
  actions[fn("writeNote")] = write;
  await act(async () => refuse());
  await settle();
  await wait(RETRY_WAITS_MS[0]);
  expect(files.get(NOTE)!.text).toBe(MINE);
});

describe("another workspace, and signing out", () => {
  const underKey = (id: string) => Object.keys(window.localStorage).filter((key) => key.includes(`\u001f${id}\u001f`) && (window.localStorage.getItem(key) ?? "").includes("my words"));
  /** A save of `w1`'s note refused once `w2` is open, within the second its draft takes to be written down. */
  const refusedNextDoor = async () => {
    let refuse!: () => void;
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
    await select(NOTE);
    await type(MINE);
    await act(async () => void browser.flushAutosave());
    await type(`${MINE}more`);
    await open("w2");
    await act(async () => refuse());
    await settle();
  };

  test("words are never filed under the workspace opened since, by typing there", async () => {
    await refusedNextDoor();
    await act(async () => void browser.select(OTHER));
    await settle();
    await type("# other\n\nnext door\n");
    await wait(2_000);
    expect(underKey("w1").length).toBeGreaterThan(0);
    expect(underKey("w2")).toEqual([]);
  });

  test("nor by closing the console", async () => {
    await refusedNextDoor();
    unmount();
    await settle();
    expect(underKey("w2")).toEqual([]);
    mount();
  });

  test("nothing is sent once signing out has begun, or the console has closed", async () => {
    failWrites = down;
    await typeAndLeave();
    act(() => void endSession());
    window.localStorage.clear();
    writes = [];
    for (const ms of RETRY_WAITS_MS) await wait(ms);
    expect(writes).toEqual([]);
    expect(underKey("w1")).toEqual([]);
  });
});

test("a refusal leaves the line after its time, and takes it from what was done before", async () => {
  act(() => browser.say("Copied"));
  await act(async () => browser.rename(NOTE, "a/b"));
  expect(browser.toasts).toHaveLength(1);
  expect(browser.toasts[0]).toMatchObject({ icon: "bang" });
  act(() => browser.dismissToast(browser.toasts[0]!.id));
  expect(lines()).toEqual(["Copied"]);
});
