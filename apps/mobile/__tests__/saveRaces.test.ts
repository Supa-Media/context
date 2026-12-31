/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import type { FileBrowser } from "../features/console/files/browser";
import "./gatewayActions";
import { AUTOSAVE_IDLE_MS } from "../features/console/files/autosave";
import { SAVE_TIMEOUT_MS } from "../features/console/files/editor";
import { PERSIST_DEBOUNCE_MS } from "../features/offline/offlineNotes/contract";
import type { FolderListing, OpenNote, SaveResult } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * SAVES THAT ANSWER LATE, AGAINST THE REAL HOOK AND A BUCKET THAT KEEPS SCORE.
 *
 * Jhon's editor state-machine audit (2026-11-30) found three ways a person's
 * words were lost, each about an answer arriving out of order with what the
 * person did next:
 *
 *  1. A note reopened while its save was in flight opened the version the
 *     save was replacing, and the next autosave wrote that over the newer
 *     edit, with no conflict shown.
 *  2. A save landing deleted the device copy even when the person had kept
 *     typing, so those keystrokes lived only in memory until the next
 *     autosave: lost to a crash, a reload or a closed tab.
 *  3. A slow save that timed out still landed, and the retry was refused as
 *     "someone else wrote this note" about this device's own save.
 *
 * The bucket here is a real one in miniature: it holds a text and an etag per
 * note, refuses a write whose etag is not its current one, and can commit a
 * write without answering it — which is what a save that times out is, seen
 * from the server. Every test ends by asking the bucket, not the editor, what
 * survived.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted; counts are failing tests here.
 *
 *   `settleDraft` replaced by the old unconditional `forgetDraft`          1
 *   `newestOf` in `openNote` returning the read unchanged                   1
 *   `afterLanding` always dispatching `saveSucceeded` (no reopen check)     2
 *   the late landing ignored again (`if (!gaveUp) return` → `return`)       1
 *   the refusal's ledger check dropped                                      2
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  return { useQueries: () => ({}), useConvex: () => ({ query: async () => null }),
    useAction: (ref: never) => {
      const name = getFunctionName(ref);
      bound[name] ??= (args: never) => actions[name]!(args);
      return bound[name];
    },
    useQuery: () => undefined,
    useMutation: () => async () => undefined,
  };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const NOTE = "1-projects/note.md";
const OTHER = "1-projects/other.md";
const ORIGINAL = "# note\n\noriginal\n";

const ROOT_LISTING: FolderListing = {
  path: "",
  folderDefault: "private",
  entries: [NOTE, OTHER].map((path) => ({
    kind: "file" as const,
    path,
    name: path.split("/").pop()!,
    visibility: "private" as const,
    inherited: "private" as const,
    exception: false,
    readOnly: false,
  })),
  truncated: false,
  manifestUsable: true,
};

interface Write {
  path: string;
  text: string;
  expectedEtag?: string;
}

/** The bucket: what it holds now, per note. */
let bucket: Map<string, { text: string; etag: string }>;
let version: number;
/** Every write the editor sent, in order, with what the bucket said. */
let sent: Array<Write & { outcome?: "stored" | "refused" }>;
/** Writes the bucket has received and not yet acted on, oldest first. */
let held: Array<{
  write: Write & { outcome?: "stored" | "refused" };
  /** Store it (or refuse it) and answer. */
  land: () => void;
  /** Store it and never answer: the save the client stops waiting for. */
  commitSilently: () => SaveResult | null;
  /** Answer a write already committed silently. */
  answerLate: (result: SaveResult) => void;
}>;
let gate: boolean;
/** Reads held open, by path: resolved with what the bucket held when they *left*. */
let slowReads: Set<string>;
let heldReads: Map<string, () => void>;

function snapshot(path: string): OpenNote {
  const stored = bucket.get(path)!;
  return {
    path,
    text: stored.text,
    etag: stored.etag,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

function commit(write: Write): SaveResult {
  const current = bucket.get(write.path)!;
  if (write.expectedEtag !== current.etag) {
    throw new ConvexError({
      code: "CONFLICT",
      message: "Somebody else saved this note first.",
      currentEtag: current.etag,
    });
  }
  version += 1;
  const etag = `v${version}`;
  bucket.set(write.path, { text: write.text, etag });
  return { path: write.path, etag, conflictCheck: "conditional" };
}

let browser: FileBrowser;

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

async function tick(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await settle();
}

async function type(text: string) {
  act(() => browser.setDraft(text));
  await settle();
}

async function open(path: string) {
  await act(async () => {
    browser.select(path);
  });
  await settle();
}

const T2 = "# note\n\nfirst paragraph\n";
const T3 = "# note\n\nfirst paragraph\n\nsecond, typed while it saved\n";

describe("saves that answer late", () => {
  let unmount: () => void;

  beforeEach(async () => {
    jest.useFakeTimers();
    window.localStorage.clear();
    bucket = new Map([
      [NOTE, { text: ORIGINAL, etag: "v0" }],
      [OTHER, { text: "# other\n", etag: "o0" }],
    ]);
    version = 0;
    sent = [];
    held = [];
    gate = true;
    slowReads = new Set();
    heldReads = new Map();

    actions["functions/files:listFiles"] = async () => ROOT_LISTING;
    actions["functions/files:readNote"] = (async (args: { path: string }) => {
      // What the bucket holds as the read leaves, which is the whole bug.
      const seen = snapshot(args.path);
      if (!slowReads.has(args.path)) return seen;
      return await new Promise<OpenNote>((resolve) => heldReads.set(args.path, () => resolve(seen)));
    }) as (args: never) => Promise<unknown>;
    actions["functions/files:writeNote"] = (async (args: Write) => {
      const write: Write & { outcome?: "stored" | "refused" } = {
        path: args.path,
        text: args.text,
        expectedEtag: args.expectedEtag,
      };
      sent.push(write);
      const run = () => {
        try {
          const result = commit(write);
          write.outcome = "stored";
          return result;
        } catch (error) {
          write.outcome = "refused";
          throw error;
        }
      };
      if (!gate) return run();
      return await new Promise<SaveResult>((resolve, reject) => {
        held.push({
          write,
          land: () => {
            try {
              resolve(run());
            } catch (error) {
              reject(error);
            }
          },
          commitSilently: () => {
            try {
              return run();
            } catch {
              return null;
            }
          },
          answerLate: (result) => resolve(result),
        });
      });
    }) as (args: never) => Promise<unknown>;

    unmount = mount();
    await settle();
    await open(NOTE);
    expect(browser.editor.status).toBe("clean");
    expect(browser.editor.draft).toBe(ORIGINAL);
  });

  afterEach(() => {
    unmount();
    jest.useRealTimers();
  });

  /** Land every held write, oldest first, until none are left. */
  async function landAll() {
    for (let guard = 0; guard < 10 && held.length > 0; guard += 1) {
      const next = held.shift()!;
      act(() => next.land());
      await settle();
    }
  }

  /* ------------------------------ typing during a save ----------------------- */

  test("typing during a save: the newer text reaches the bucket, on top of the save", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    expect(held).toHaveLength(1);
    expect(browser.editor.status).toBe("saving");

    // Keep typing while it is out.
    await type(T3);
    await landAll();
    expect(browser.editor.draft).toBe(T3);
    expect(browser.editor.status).toBe("dirty");

    await tick(AUTOSAVE_IDLE_MS);
    await landAll();

    expect(bucket.get(NOTE)!.text).toBe(T3);
    expect(sent.every((write) => write.outcome === "stored")).toBe(true);
    expect(browser.editor.status).toBe("saved");
  });

  test("typing during a save survives a crash right after it lands (bug 2)", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    expect(held).toHaveLength(1);

    await type(T3);
    await landAll();
    // The device copy is written down within its debounce, well before the
    // next autosave would have sent the text.
    await tick(PERSIST_DEBOUNCE_MS);
    expect(held).toHaveLength(0);
    expect(bucket.get(NOTE)!.text).toBe(T2);

    // The tab dies before the next autosave.
    unmount();
    unmount = mount();
    await settle();
    await open(NOTE);

    // What was typed during the save is back, as ordinary unsaved changes on
    // top of the version that save made — not a conflict with itself.
    expect(browser.editor.draft).toBe(T3);
    expect(browser.editor.status).toBe("dirty");
    gate = false;
    act(() => browser.save());
    await settle();
    expect(bucket.get(NOTE)!.text).toBe(T3);
    expect(sent.filter((write) => write.outcome === "refused")).toEqual([]);
  });

  test("a save that lands with nothing typed since clears the device copy", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    await landAll();
    await tick(PERSIST_DEBOUNCE_MS);

    unmount();
    unmount = mount();
    await settle();
    await open(NOTE);
    expect(browser.editor.draft).toBe(T2);
    expect(browser.editor.status).toBe("clean");
  });

  /* ------------------------------ reopening during a save -------------------- */

  test("a reopen whose read left before the save landed opens the saved text (bug 1)", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    expect(held).toHaveLength(1);

    await open(OTHER);
    slowReads.add(NOTE);
    await open(NOTE);
    // The read has left, and saw the version the save is replacing.
    expect(heldReads.has(NOTE)).toBe(true);

    await landAll();
    act(() => heldReads.get(NOTE)!());
    await settle();

    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe(T2);
    expect(browser.editor.etag).toBe(bucket.get(NOTE)!.etag);

    // Typing on from here writes on top of the save, and nothing is lost.
    gate = false;
    await type(T3);
    await tick(AUTOSAVE_IDLE_MS);
    expect(bucket.get(NOTE)!.text).toBe(T3);
  });

  test("a reopen that showed the older text is moved onto the save when it lands", async () => {
    // Flushed at once, so the device copy has not been written down yet and
    // the reopen has only the bucket's older version to show.
    await type(T2);
    act(() => {
      browser.flushAutosave();
    });
    await settle();
    expect(held).toHaveLength(1);

    await open(OTHER);
    await open(NOTE);
    expect(browser.editor.draft).toBe(ORIGINAL);

    await landAll();
    expect(browser.editor.draft).toBe(T2);
    expect(browser.editor.status).toBe("clean");
    expect(browser.editor.etag).toBe(bucket.get(NOTE)!.etag);

    // Nothing armed to write the older text back.
    await tick(AUTOSAVE_IDLE_MS * 3);
    expect(bucket.get(NOTE)!.text).toBe(T2);
  });

  test("typing into the older text before the save lands is a conflict, never an overwrite", async () => {
    await type(T2);
    act(() => {
      browser.flushAutosave();
    });
    await settle();

    await open(OTHER);
    await open(NOTE);
    expect(browser.editor.draft).toBe(ORIGINAL);
    const typedOnOld = `${ORIGINAL}\nadded to the older text\n`;
    await type(typedOnOld);

    await landAll();
    expect(browser.editor.status).toBe("conflict");
    expect(browser.editor.draft).toBe(typedOnOld);

    // However long it sits, nothing is written over the save.
    gate = false;
    await tick(AUTOSAVE_IDLE_MS * 5);
    expect(bucket.get(NOTE)!.text).toBe(T2);
    expect(sent.filter((write) => write.text === typedOnOld)).toEqual([]);
  });

  /* ------------------------------ a save that timed out ---------------------- */

  test("a timed-out save that landed silently: the retry is not a conflict (bug 3)", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    expect(held).toHaveLength(1);

    // The bucket stores it; the answer never comes back.
    const lost = held.shift()!;
    lost.commitSilently();
    await tick(SAVE_TIMEOUT_MS + 1_000);
    expect(browser.editor.status).toBe("error");

    // The person presses Save again.
    gate = false;
    act(() => browser.save());
    await settle();
    await settle();

    expect(browser.editor.status).not.toBe("conflict");
    expect(browser.editor.status).toBe("saved");
    expect(bucket.get(NOTE)!.text).toBe(T2);
    expect(browser.editor.etag).toBe(bucket.get(NOTE)!.etag);
  });

  test("a timed-out save whose answer comes late moves the editor onto it", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    const late = held.shift()!;
    const result = late.commitSilently()!;
    await tick(SAVE_TIMEOUT_MS + 1_000);
    expect(browser.editor.status).toBe("error");

    act(() => late.answerLate(result));
    await settle();
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.etag).toBe(result.etag);

    // And the next edit is an ordinary save on top of it.
    gate = false;
    await type(T3);
    await tick(AUTOSAVE_IDLE_MS);
    expect(bucket.get(NOTE)!.text).toBe(T3);
    expect(sent.filter((write) => write.outcome === "refused")).toEqual([]);
  });

  test("a retry already out when the late answer comes is still not a conflict", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    const late = held.shift()!;
    const result = late.commitSilently()!;
    await tick(SAVE_TIMEOUT_MS + 1_000);

    // Typing more re-arms the autosave; that retry goes out against the old etag.
    await type(T3);
    await tick(AUTOSAVE_IDLE_MS);
    expect(held).toHaveLength(1);

    act(() => late.answerLate(result));
    await settle();
    gate = false;
    await landAll();
    await settle();

    expect(browser.editor.status).not.toBe("conflict");
    expect(bucket.get(NOTE)!.text).toBe(T3);
    expect(browser.editor.status).toBe("saved");
  });

  test("somebody else's write after a timeout is still a conflict", async () => {
    await type(T2);
    await tick(AUTOSAVE_IDLE_MS);
    // The save never reached the bucket; somebody else wrote instead.
    held.shift();
    bucket.set(NOTE, { text: "# note\n\ntheirs\n", etag: "theirs" });
    await tick(SAVE_TIMEOUT_MS + 1_000);

    gate = false;
    act(() => browser.save());
    await settle();
    await settle();

    expect(browser.editor.status).toBe("conflict");
    expect(bucket.get(NOTE)!.text).toBe("# note\n\ntheirs\n");
  });
});
