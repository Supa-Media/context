/**
 * @jest-environment jsdom
 */

/*
  SUPA-484, unit level, no browser. Two windows pick the same untitled name.
  This window's create is held in flight, its person keeps typing, and the
  create is then refused as taken. The retarget must send the newest typed
  text to the next name: no typed word may be lost on the way.
*/

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";
import { untitledStem } from "../features/console/files/untitled";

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

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const FOLDER = "0-inbox";
const STEM = untitledStem(new Date());
const MADE = `${FOLDER}/${STEM}.md`;
const NEXT = `${FOLDER}/${STEM}-2.md`;

function name(fn: string): string {
  return `functions/files:${fn}`;
}

let files: Map<string, string>;

function listing(path: string): FolderListing {
  const prefix = path === "" ? "" : `${path}/`;
  const notes = [...files.keys()]
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
    .map((key) => ({
      kind: "file" as const,
      path: key,
      name: key.slice(prefix.length),
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    }));
  const folders =
    path === ""
      ? [{ kind: "folder" as const, path: FOLDER, name: FOLDER, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false }]
      : [];
  return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...folders, ...notes] };
}

let browser: FileBrowser;

// Each fixture has its own file map. Keep offline drafts from other fixtures out of it.
let fixture = 0;
function mount(): () => void {
  const workspaceId = `w${++fixture}`;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId, tier: "private", canEdit: true });
    return null;
  }
  act(() => {
    root.render(createElement(Probe));
  });
  return () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  await act(async () => {
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

function held<T>(): { promise: Promise<T>; release: (value: T) => void; fail: (error: unknown) => void } {
  let release!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return { promise, release, fail };
}

function taken(): ConvexError<{ code: string; message: string }> {
  return new ConvexError({ code: "CONFLICT", message: "A file already exists at that path. Reload to see it." });
}

describe("SUPA-484: typed words survive a create refused as taken", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([["index.md", "# index\n"]]);
    actions[name("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[name("readNote")] = async (args: never) => {
      const path = (args as { path: string }).path;
      return { path, text: files.get(path) ?? "", etag: `etag:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[name("writeNote")] = async (args: never) => {
      const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
      if (expectedEtag === undefined && files.has(path)) throw taken();
      files.set(path, text);
      return { kind: "written", path, etag: `etag:${path}:${text.length}`, bytes: text.length, conflictCheck: "conditional", forms: [] };
    };
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("words typed while the create is out reach the next name", async () => {
    const container = mount();
    unmount = container;
    await settle();
    await act(async () => {
      browser.ensureListing(FOLDER);
    });
    await settle();

    // Another window takes the name first; this window's create is held until it is refused.
    const first = held<unknown>();
    const real = actions[name("writeNote")]!;
    actions[name("writeNote")] = (args: never) => {
      const { path, expectedEtag } = args as { path: string; expectedEtag?: string };
      if (path === MADE && expectedEtag === undefined) return first.promise.then(() => real(args));
      return real(args);
    };

    await act(async () => {
      browser.createUntitled(FOLDER, "note");
    });
    await act(async () => {
      browser.setDraft(`# \n\nFirst\n`);
    });
    await act(async () => {
      browser.save();
    });
    // Typed while the create is out.
    await act(async () => {
      browser.setDraft(`# \n\nFirst\nSecond\n`);
    });
    await act(async () => {
      browser.save();
    });
    files.set(MADE, "# \n\nOther window\n");
    await act(async () => {
      first.release(undefined);
    });
    await settle();

    expect(files.get(NEXT)).toBe(`# \n\nFirst\nSecond\n`);
    expect(files.get(MADE)).toBe("# \n\nOther window\n");
    expect(browser.notice).toBeNull();
  });
});

describe("SUPA-484: the refusal lands in the same turn as the typing", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([["index.md", "# index\n"]]);
    actions[name("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[name("readNote")] = async (args: never) => {
      const path = (args as { path: string }).path;
      return { path, text: files.get(path) ?? "", etag: `etag:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[name("writeNote")] = async (args: never) => {
      const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
      if (expectedEtag === undefined && files.has(path)) throw taken();
      files.set(path, text);
      return { kind: "written", path, etag: `etag:${path}:${text.length}`, bytes: text.length, conflictCheck: "conditional", forms: [] };
    };
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("a keystroke and the taken-name refusal in one turn: the retarget keeps the keystroke", async () => {
    unmount = mount();
    await settle();
    await act(async () => {
      browser.ensureListing(FOLDER);
    });
    await settle();

    const refuse = held<unknown>();
    const real = actions[name("writeNote")]!;
    actions[name("writeNote")] = (args: never) => {
      const { path, expectedEtag } = args as { path: string; expectedEtag?: string };
      if (path === MADE && expectedEtag === undefined) return refuse.promise.then(() => real(args));
      return real(args);
    };

    await act(async () => {
      browser.createUntitled(FOLDER, "note");
    });
    await act(async () => {
      browser.setDraft(`# \n\nFirst\n`);
    });
    await act(async () => {
      browser.save();
    });
    // The keystroke and the refusal arrive in the same turn: no render between them.
    await act(async () => {
      browser.setDraft(`# \n\nFirst\nSecond\n`);
      refuse.fail(taken());
    });
    await settle();

    expect(files.get(NEXT)).toBe(`# \n\nFirst\nSecond\n`);
    expect(browser.notice).toBeNull();
  });
});

describe("SUPA-484: the person switches notes before the retarget", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([["index.md", "# index\n"]]);
    actions[name("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[name("readNote")] = async (args: never) => {
      const path = (args as { path: string }).path;
      return { path, text: files.get(path) ?? "", etag: `etag:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[name("writeNote")] = async (args: never) => {
      const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
      if (expectedEtag === undefined && files.has(path)) throw taken();
      files.set(path, text);
      return { kind: "written", path, etag: `etag:${path}:${text.length}`, bytes: text.length, conflictCheck: "conditional", forms: [] };
    };
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("the create is refused after the person has moved to another note: no words move into it, and the draft is kept or said", async () => {
    unmount = mount();
    await settle();
    await act(async () => {
      browser.ensureListing(FOLDER);
    });
    await settle();

    const OTHER = `${FOLDER}/other.md`;
    files.set(OTHER, "# other\n");
    const refuse = held<unknown>();
    const real = actions[name("writeNote")]!;
    actions[name("writeNote")] = (args: never) => {
      const { path, expectedEtag } = args as { path: string; expectedEtag?: string };
      if (path === MADE && expectedEtag === undefined) return refuse.promise.then(() => real(args));
      return real(args);
    };

    await act(async () => {
      browser.createUntitled(FOLDER, "note");
    });
    await act(async () => {
      browser.setDraft(`# \n\nFirst\n`);
    });
    await act(async () => {
      browser.save();
    });
    // The person opens another note while the create is out, then the refusal arrives.
    await act(async () => {
      browser.select(OTHER);
    });
    await settle();
    await act(async () => {
      refuse.fail(taken());
    });
    await settle();

    // No words of the first note are written into the other note.
    expect(files.get(OTHER)).toBe("# other\n");
    // The words are never silently dropped: the next name or the device copy keeps them, or the person is told.
    const kept = files.get(NEXT) === `# \n\nFirst\n`;
    const onDevice = Object.keys(window.localStorage).some((key) => (window.localStorage.getItem(key) ?? "").includes("First"));
    expect(kept || onDevice || browser.notice !== null).toBe(true);
  });
});

describe("SUPA-484: a create whose answer was lost is not copied to the next name", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([["index.md", "# index\n"]]);
    actions[name("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[name("readNote")] = async (args: never) => {
      const path = (args as { path: string }).path;
      return { path, text: files.get(path) ?? "", etag: `etag:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[name("writeNote")] = async (args: never) => {
      const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
      if (expectedEtag === undefined && files.has(path)) throw taken();
      files.set(path, text);
      return { kind: "written", path, etag: `etag:${path}:${text.length}`, bytes: text.length, conflictCheck: "conditional", forms: [] };
    };
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("the first create landed but its answer was lost: the retry takes the name as saved, no second copy", async () => {
    const container = mount();
    unmount = container;
    await settle();
    await act(async () => {
      browser.ensureListing(FOLDER);
    });
    await settle();

    // The first attempt writes its bytes, then its answer is lost.
    const real = actions[name("writeNote")]!;
    let lost = false;
    actions[name("writeNote")] = async (args: never) => {
      const { path, expectedEtag } = args as { path: string; expectedEtag?: string };
      if (!lost && path === MADE && expectedEtag === undefined) {
        lost = true;
        files.set(MADE, (args as { text: string }).text);
        throw new ConvexError({ code: "STORAGE_FAILED", message: "Your bucket did not complete that request. Try again." });
      }
      return real(args);
    };

    await act(async () => {
      browser.createUntitled(FOLDER, "note");
    });
    await act(async () => {
      browser.setDraft(`# \n\nOnce\n`);
    });
    await act(async () => {
      browser.save();
    });
    await settle();
    // The retry after the first delay (FIRST_SAVE_RETRY_MS[0]).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_300));
    });
    await settle();

    expect(lost).toBe(true);
    expect(files.get(MADE)).toBe(`# \n\nOnce\n`);
    expect(files.has(NEXT)).toBe(false);
  });
});
