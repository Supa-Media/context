/**
 * @jest-environment jsdom
 */

/**
 * The press end to end over a stand-in server (`useLinkedNote.ts`): what is
 * asked, what is written, and what opens. The one rule: nothing is written
 * unless the server's own list was read for this press and did not have it.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import type { FileBrowser } from "../features/console/files/browser";
import type { FileEntry } from "../features/console/files/types";
import type { LinkedNote } from "../features/console/files/useLinkedNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
// This stand-in serves the legacy bucket tree through the actions below.
jest.mock("../features/console/files/fileBrowser/visibleNotePaths", () => ({ visibleNotePaths: async () => null }));

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  const client = { query: async () => null, watchQuery: () => ({ localQueryResult: () => [], onUpdate: () => () => {} }) };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => client };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useLinkedNote } from "../features/console/files/useLinkedNote";

const HERE = "study/monday.md";
const at = (fn: string) => `functions/files:${fn}`;

let bucket: Map<string, string>;
/** What the list answers when it is not the bucket: behind it, or refusing. */
let listed: (() => Promise<unknown>) | null;
let writes: { path: string; expectedEtag?: string }[];
let browser: FileBrowser;
let linked: LinkedNote;
let searched: string[];
let unmount: (() => void) | null = null;

function rows(folder: string): FileEntry[] {
  const prefix = folder === "" ? "" : `${folder}/`;
  const names = new Map<string, "file" | "folder">();
  for (const path of bucket.keys()) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    names.set(rest.split("/")[0]!, rest.includes("/") ? "folder" : "file");
  }
  return [...names].map(([name, kind]) => ({
    kind, name, path: `${prefix}${name}`, visibility: "private", inherited: "private", exception: false, readOnly: false,
  }));
}

beforeEach(() => {
  bucket = new Map([[HERE, "see [[Romans 8]]\n"], ["index.md", "# index\n"]]);
  listed = null;
  writes = [];
  searched = [];
  actions[at("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: rows(path) };
  };
  actions[at("notePaths")] = async () => (listed === null ? { kind: "notePaths", paths: [...bucket.keys()] } : await listed());
  actions[at("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    if (!bucket.has(path)) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    return { path, text: bucket.get(path)!, etag: `e:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
  };
  actions[at("writeNote")] = async (args: never) => {
    const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
    writes.push({ path, ...(expectedEtag === undefined ? {} : { expectedEtag }) });
    if (expectedEtag === undefined && bucket.has(path)) {
      throw new ConvexError({ code: "CONFLICT", message: "A file already exists at that path. Reload to see it." });
    }
    bucket.set(path, text);
    return { kind: "written", path, etag: `e:${path}`, bytes: text.length, conflictCheck: "conditional", forms: [] };
  };
});
afterEach(() => {
  unmount?.();
  unmount = null;
});

const settle = () =>
  act(async () => {
    for (let n = 0; n < 40; n += 1) await Promise.resolve();
  });

async function open(allowed = true) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    linked = useLinkedNote({ files: browser, from: browser.notFound ?? browser.editor.path, onSearch: (words) => searched.push(words), allowed });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  await settle();
  await act(async () => void browser.select(HERE));
  await settle();
  expect(browser.editor.path).toBe(HERE);
}

const press = async (...targets: string[]) => {
  act(() => {
    for (const target of targets) linked.press?.(target);
  });
  await settle();
};

test("a note nobody has is made once beside this one and opened, however fast it is pressed", async () => {
  await open();
  await press("Romans 8", "Romans 8", "romans-8");
  expect(writes).toEqual([{ path: "study/Romans 8.md" }]);
  expect(browser.editor.path).toBe("study/Romans 8.md");
  expect(browser.notice).toBeNull();
  expect(browser.linkPaths.filter((path) => path === "study/Romans 8.md")).toHaveLength(1);
});

test("an address a move forwarded opens the note it leads to, and nothing is written", async () => {
  await open();
  bucket.set("study/renamed.md", "# there\n");
  actions[at("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    if (path === "study/old.page.md" || path === "study/renamed.md") {
      return {
        kind: "file", path: "study/renamed.md", text: "# there\n", etag: "e:renamed",
        visibility: "private", inherited: "private", exception: false, readOnly: false,
      };
    }
    throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
  };
  await press("/study/old.page.md");
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe("study/renamed.md");
});

test("when the path check errors, nothing is made at the old path", async () => {
  await open();
  actions[at("readNote")] = async () => {
    throw new Error("network down");
  };
  await press("/study/old.page.md");
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe(HERE);
  expect(browser.toasts.at(-1)?.message).toMatch(/Couldn't check whether/);
});

test("when the path check is refused, nothing is made at the old path", async () => {
  await open();
  actions[at("readNote")] = async () => {
    throw new ConvexError({ code: "STORAGE_UNUSABLE", message: "This context's bucket is not usable right now." });
  };
  await press("/study/old.page.md");
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe(HERE);
  expect(browser.toasts.at(-1)?.message).toMatch(/Couldn't check whether/);
});

test("a note in a folder nobody has opened is opened, and nothing is written", async () => {
  await open();
  bucket.set("far/away/romans-8.md", "# there\n");
  await press("Romans 8");
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe("far/away/romans-8.md");
});

test("two notes with the name ask which, and the pick opens", async () => {
  await open();
  bucket.set("a/Romans 8.md", "").set("b/Romans 8.md", "");
  await press("Romans 8");
  expect(writes).toEqual([]);
  expect(linked.asked?.paths).toEqual(["a/Romans 8.md", "b/Romans 8.md"]);
  act(() => linked.pick("b/Romans 8.md"));
  await settle();
  expect(browser.editor.path).toBe("b/Romans 8.md");
  expect(linked.asked).toBeNull();
});

test.each([
  ["refuses", async () => { throw new Error("no"); }],
  ["has no list yet", async () => ({ kind: "notePaths", paths: null })],
])("when the server %s, nothing is made and Search opens with the name", async (_, answer) => {
  await open();
  listed = answer;
  await press("Romans 8");
  expect(writes).toEqual([]);
  expect(searched).toEqual(["Romans 8"]);
  expect(browser.editor.path).toBe(HERE);
});

test("a note made elsewhere between the check and the write is opened, not overwritten", async () => {
  await open();
  listed = async () => {
    const before = [...bucket.keys()];
    bucket.set("study/Romans 8.md", "# theirs\n");
    return { kind: "notePaths", paths: before };
  };
  await press("Romans 8");
  expect(bucket.get("study/Romans 8.md")).toBe("# theirs\n");
  expect(browser.editor.path).toBe("study/Romans 8.md");
  expect(browser.notice).toBeNull();
});

test("somebody who has moved on is left where they are, and nothing is made", async () => {
  await open();
  let answer!: (value: unknown) => void;
  listed = () => new Promise((resolve) => (answer = resolve));
  await press("Romans 8");
  await act(async () => void browser.select("index.md"));
  await settle();
  answer({ kind: "notePaths", paths: [HERE] });
  await settle();
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe("index.md");
});

test("who can't add notes, and everyone in the iPhone app, has nothing to press", async () => {
  await open(false);
  expect(linked.press).toBeUndefined();
  unmount?.();
  const os = Platform.OS;
  (Platform as { OS: string }).OS = "ios";
  try {
    await open();
    expect(linked.press).toBeUndefined();
  } finally {
    (Platform as { OS: string }).OS = os;
  }
});

/** The page an address nothing is at draws; its Create is `linked.create`. */
const notFoundAt = async (path: string) => {
  await open();
  await act(async () => void browser.select(path));
  await settle();
  expect(browser.notFound).toBe(path);
};
const create = async (path: string) => {
  act(() => linked.create?.(path, { x: 1, y: 2, width: 3, height: 4 }));
  await settle();
};

test("Create on the Not found page opens a note with the name in another folder, and writes nothing", async () => {
  await notFoundAt("study/qa-elsewhere.md");
  bucket.set("far/away/Qa Elsewhere.md", "# there\n");
  await create("study/qa-elsewhere.md");
  expect(writes).toEqual([]);
  expect(browser.editor.path).toBe("far/away/Qa Elsewhere.md");
});

test("Create asks which of two notes with the name, at the button, and the pick opens", async () => {
  await notFoundAt("study/qa-twin.md");
  bucket.set("a/Qa Twin.md", "").set("b/Qa Twin.md", "");
  await create("study/qa-twin.md");
  expect(writes).toEqual([]);
  expect(linked.asked).toEqual({ name: "qa-twin", paths: ["a/Qa Twin.md", "b/Qa Twin.md"], at: { x: 1, y: 2, width: 3, height: 4 } });
  act(() => linked.pick("b/Qa Twin.md"));
  await settle();
  expect(browser.editor.path).toBe("b/Qa Twin.md");
});

test("Create makes the note at the address when nobody has the name, and nothing when the check fails", async () => {
  await notFoundAt("study/new-one.md");
  listed = async () => { throw new Error("no"); };
  await create("study/new-one.md");
  expect(writes).toEqual([]);
  expect(browser.toasts.at(-1)?.message).toMatch(/Couldn't check whether new-one already exists/);
  listed = null;
  await create("study/new-one.md");
  expect(writes).toEqual([{ path: "study/new-one.md" }]);
  expect(browser.editor.path).toBe("study/new-one.md");
});

test("a link above the top of the workspace says why, and makes nothing", async () => {
  await open();
  await press("../../../x");
  expect(writes).toEqual([]);
  expect(browser.toasts.at(-1)?.message).toMatch(/above the top of this workspace/);
});
