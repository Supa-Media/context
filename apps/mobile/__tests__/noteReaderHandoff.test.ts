/**
 * @jest-environment jsdom
 */

/**
 * THE NOTE READER'S READ IS THE FIRST OPEN'S READ, ONCE.
 *
 * A note address shows the note read-only from a small script before the app boots, then hands its read and grant
 * to the app (`noteReaderHandoff.ts`). These hold that the app opens that note with no read of its own, uses the
 * hand-off once and only for the note it read, seeds the grant cache in memory, and takes the overlay away.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
const calls: { name: string; args: unknown }[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => {
      calls.push({ name, args });
      return actions[name]!(args);
    };
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { ConsoleGrantCache } from "../features/agent/consoleGrantCache";
import {
  NOTE_READER_BACKSTOP_MS,
  NOTE_READER_OVERLAY_ID,
  NOTE_READER_READY_EVENT,
  createNoteReaderHandoff,
  noteReaderValue,
  resetNoteReaderHandoffForTests,
  type NoteReaderHost,
} from "../features/console/files/noteReaderHandoff";

const NOTE = "1-projects/note.md";
const OTHER = "1-projects/other.md";

function entry(path: string) {
  return { kind: "file" as const, path, name: path.split("/").pop()!, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false };
}

const ROOT: FolderListing = { path: "", folderDefault: "private", entries: [entry(NOTE), entry(OTHER)], truncated: false, manifestUsable: true };

function gatewayRead(path: string, text = "# from the reader\n") {
  return { kind: "file", path, text, etag: "etag-reader", visibility: "private", inherited: "private", exception: false, readOnly: false, encrypted: false };
}

function readerValue(overrides: Record<string, unknown> = {}) {
  return {
    slug: "alpha",
    path: NOTE,
    workspaceId: "w1",
    read: gatewayRead(NOTE),
    grant: { accessToken: "reader-token", expiresAt: Date.now() + 3_600_000, scopes: ["read"] },
    ...overrides,
  };
}

/** A page with an overlay, a ready event and a clock the test turns. */
function fakeHost() {
  let removed = 0;
  const listeners: (() => void)[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const host: NoteReaderHost = {
    document: { getElementById: (id) => (id === NOTE_READER_OVERLAY_ID ? { remove: () => void removed++ } : null) },
    addEventListener: (type, listener) => {
      if (type === NOTE_READER_READY_EVENT) listeners.push(listener);
    },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
  };
  return {
    host,
    removed: () => removed,
    ready: (value: unknown) => {
      host.__noteReader = value;
      listeners.forEach((listener) => listener());
    },
    timers,
  };
}

describe("createNoteReaderHandoff", () => {
  test("the matching read is handed once, and the page keeps nothing", () => {
    const page = fakeHost();
    page.host.__noteReader = readerValue();
    const handoff = createNoteReaderHandoff(page.host);
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })?.text).toBe("# from the reader\n");
    expect(page.host.__noteReader).toBeUndefined();
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).toBeNull();
  });

  test("signed out, it holds nothing the reader left, or leaves after", () => {
    const page = fakeHost();
    page.host.__noteReader = readerValue();
    const handoff = createNoteReaderHandoff(page.host);
    handoff.forget();
    expect(page.host.__noteReader).toBeUndefined();
    page.ready(readerValue());
    expect(page.host.__noteReader).toBeUndefined();
    expect(handoff.takeGrant("w1")).toBeNull();
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).toBeNull();
  });

  test("another path or workspace is not handed the read, and the overlay goes", () => {
    for (const open of [{ workspaceId: "w1", path: OTHER }, { workspaceId: "w2", path: NOTE }]) {
      const page = fakeHost();
      page.host.__noteReader = readerValue();
      const handoff = createNoteReaderHandoff(page.host);
      expect(handoff.takeRead(open)).toBeNull();
      expect(page.removed()).toBe(1);
      expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).toBeNull();
    }
  });

  test("a ready event after the app's first open is ignored for the read, and its grant still seeds", () => {
    const page = fakeHost();
    const handoff = createNoteReaderHandoff(page.host);
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).toBeNull();
    page.ready(readerValue());
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).toBeNull();
    expect(handoff.takeGrant("w1")?.grant.accessToken).toBe("reader-token");
  });

  test("a ready event before the open is the open's read, even if the grant was taken first", () => {
    const page = fakeHost();
    const handoff = createNoteReaderHandoff(page.host);
    page.ready(readerValue());
    expect(handoff.takeGrant("w1")).not.toBeNull();
    expect(handoff.takeRead({ workspaceId: "w1", path: NOTE })).not.toBeNull();
  });

  test("the editor takes over at the line the person had scrolled to, once it is tall enough", () => {
    const frames: (() => void)[] = [];
    let removed = 0;
    const app = { scrollTop: 0, scrollHeight: 700, clientHeight: 600 };
    const host: NoteReaderHost = {
      document: {
        getElementById: () => ({ remove: () => void removed++, querySelector: () => ({ scrollTop: 240 }) }),
        querySelector: (selector) => (selector === ".cm-scroller" ? app : null),
      },
      requestAnimationFrame: (fn) => frames.push(fn),
      setTimeout: () => 0,
    };
    createNoteReaderHandoff(host).handOver();
    expect([removed, app.scrollTop]).toEqual([0, 0]);
    app.scrollHeight = 2000;
    frames.shift()!();
    expect([removed, app.scrollTop]).toEqual([1, 240]);
    // An editor that never grows is not waited for past a second.
    app.scrollHeight = 700;
    createNoteReaderHandoff(host).handOver();
    while (frames.length > 0) frames.shift()!();
    expect(removed).toBe(2);
  });

  test("a note nobody scrolled is handed over at once", () => {
    const page = fakeHost();
    createNoteReaderHandoff(page.host).handOver();
    expect(page.removed()).toBe(1);
  });

  test("the grant is handed once and only for its workspace", () => {
    const page = fakeHost();
    page.host.__noteReader = readerValue({ consoleInstanceId: "reader-1" });
    const handoff = createNoteReaderHandoff(page.host);
    expect(handoff.instanceId()).toBe("reader-1");
    expect(handoff.takeGrant("w2")).toBeNull();
    expect(handoff.takeGrant("w1")).toEqual({ grant: expect.objectContaining({ accessToken: "reader-token" }), consoleInstanceId: "reader-1" });
    expect(handoff.takeGrant("w1")).toBeNull();
  });

  test("a partial or malformed value is no hand-off", () => {
    expect(noteReaderValue(undefined)).toBeNull();
    expect(noteReaderValue(readerValue({ read: { kind: "file", path: NOTE } }))).toBeNull();
    expect(noteReaderValue(readerValue({ grant: { accessToken: "", expiresAt: 1, scopes: [] } }))).toBeNull();
    expect(noteReaderValue(readerValue({ workspaceId: 7 }))).toBeNull();
    expect(noteReaderValue(readerValue({ consoleInstanceId: "bad id!" }))?.consoleInstanceId).toBeUndefined();
  });

  test("the overlay goes after the backstop whatever happens", () => {
    const page = fakeHost();
    createNoteReaderHandoff(page.host);
    expect(page.timers).toHaveLength(1);
    expect(page.timers[0]!.ms).toBe(NOTE_READER_BACKSTOP_MS);
    page.timers[0]!.fn();
    expect(page.removed()).toBe(1);
  });
});

describe("ConsoleGrantCache.seed", () => {
  test("a seeded grant is held instead of minting, and refreshes like a minted one", async () => {
    const cache = new ConsoleGrantCache("instance");
    const mint = jest.fn(async () => ({ accessToken: "minted", expiresAt: Date.now() + 3_600_000, scopes: [] }));
    cache.seed("w1", { accessToken: "seeded", expiresAt: Date.now() + 3_600_000, scopes: [] });
    expect((await cache.get("w1", mint)).accessToken).toBe("seeded");
    expect(mint).not.toHaveBeenCalled();
    expect((await cache.get("w1", mint, { rejected: "seeded" })).accessToken).toBe("minted");
    cache.seed("w1", { accessToken: "late", expiresAt: Date.now() + 3_600_000, scopes: [] });
    expect((await cache.get("w1", mint)).accessToken).toBe("minted");
  });

  test("a seeded grant about to expire is minted over", async () => {
    const cache = new ConsoleGrantCache("instance");
    const mint = jest.fn(async () => ({ accessToken: "minted", expiresAt: Date.now() + 3_600_000, scopes: [] }));
    cache.seed("w1", { accessToken: "seeded", expiresAt: Date.now() + 1_000, scopes: [] });
    expect((await cache.get("w1", mint)).accessToken).toBe("minted");
  });
});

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
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

describe("FileBrowser with the note reader's hand-off", () => {
  let unmount: (() => void) | null = null;
  const reads = () => calls.filter((call) => call.name === "functions/files:readNote");
  const page = window as unknown as { __noteReader?: unknown };

  beforeEach(() => {
    calls.length = 0;
    resetNoteReaderHandoffForTests();
    actions["functions/files:listFiles"] = async () => ROOT;
    actions["functions/files:readNote"] = async (args: never) => gatewayRead((args as { path: string }).path, "# from the app\n");
    const overlay = document.createElement("div");
    overlay.id = NOTE_READER_OVERLAY_ID;
    document.body.appendChild(overlay);
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
    page.__noteReader = undefined;
    document.getElementById(NOTE_READER_OVERLAY_ID)?.remove();
  });

  test("the reader's note opens with no read of its own, once", async () => {
    page.__noteReader = readerValue();
    unmount = mount();
    await settle();
    await act(async () => browser.select(NOTE));
    await settle();
    expect(reads()).toHaveLength(0);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe("# from the reader\n");
    await act(async () => browser.select(OTHER));
    await settle();
    await act(async () => browser.select(NOTE));
    await settle();
    expect(reads()).toHaveLength(2);
    expect(browser.editor.draft).toBe("# from the app\n");
  });

  test("a different note is read as always, and the overlay goes", async () => {
    page.__noteReader = readerValue();
    unmount = mount();
    await settle();
    await act(async () => browser.select(OTHER));
    await settle();
    expect(reads()).toHaveLength(1);
    expect(browser.editor.draft).toBe("# from the app\n");
    expect(document.getElementById(NOTE_READER_OVERLAY_ID)).toBeNull();
  });

  test("another workspace's hand-off is never this workspace's read", async () => {
    page.__noteReader = readerValue({ workspaceId: "w2" });
    unmount = mount();
    await settle();
    await act(async () => browser.select(NOTE));
    await settle();
    expect(reads()).toHaveLength(1);
    expect(browser.editor.draft).toBe("# from the app\n");
  });

  test("a hand-off that lands after the app's own read began is ignored", async () => {
    unmount = mount();
    await settle();
    await act(async () => browser.select(NOTE));
    await settle();
    page.__noteReader = readerValue();
    window.dispatchEvent(new Event(NOTE_READER_READY_EVENT));
    await act(async () => browser.select(OTHER));
    await settle();
    await act(async () => browser.select(NOTE));
    await settle();
    expect(reads()).toHaveLength(3);
    expect(browser.editor.draft).toBe("# from the app\n");
  });
});

describe("how the reader finished is counted once, as a fixed word", () => {
  const { createNoteReaderHandoff: create, noteReaderOutcome: outcomeOf } =
    require("../features/console/files/noteReaderHandoff") as typeof import("../features/console/files/noteReaderHandoff");
  const hostWith = (outcome?: unknown) => {
    const listeners: Record<string, () => void> = {};
    const host = {
      __noteReaderOutcome: outcome,
      addEventListener: (type: string, listener: () => void) => void (listeners[type] = listener),
      setTimeout: () => 0,
    };
    return { host, fire: (type: string) => listeners[type]?.() };
  };

  test("an outcome already on the page is reported when the hand-off starts", () => {
    const seen: unknown[] = [];
    create(hostWith({ outcome: "no-sign-in", ms: 12, renewed: false }).host, 10, (o) => seen.push(o));
    expect(seen).toEqual([{ outcome: "no-sign-in", ms: 12, renewed: false }]);
  });

  test("one that lands later is reported on the reader's event, and only once", () => {
    const seen: unknown[] = [];
    const { host, fire } = hostWith();
    create(host, 10, (o) => seen.push(o));
    expect(seen).toEqual([]);
    host.__noteReaderOutcome = { outcome: "shown", ms: 1700, renewed: true };
    fire("note-reader:outcome");
    fire("note-reader:outcome");
    expect(seen).toEqual([{ outcome: "shown", ms: 1700, renewed: true }]);
  });

  test("anything but the fixed words is 'other', and nothing else rides along", () => {
    expect(outcomeOf({ outcome: "projects/secret.md", ms: 5, renewed: "yes", path: "x" })).toEqual({ outcome: "other", ms: 5, renewed: false });
    expect(outcomeOf({ outcome: "late", ms: -1 })).toEqual({ outcome: "late", ms: 0, renewed: false });
    expect(outcomeOf(undefined)).toBeNull();
  });

  test("a page with no reader reports nothing", () => {
    const seen: unknown[] = [];
    create(hostWith().host, 10, (o) => seen.push(o));
    expect(seen).toEqual([]);
  });
});
