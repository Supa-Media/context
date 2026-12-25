/**
 * @jest-environment jsdom
 */

/**
 * FAILING REPRODUCTION for SUPA-416. Not for merge: the second case fails on main.
 *
 * It is not a test of the 7-second wait. That wait was the test machine's network: the browser held
 * `POST /files/write` for 6.2 to 6.4 s before sending it, because an idle HTTP/3 connection had stopped answering,
 * and the gateway then answered in about 0.3 s. The same machine stalls the same way on an unrelated site, and a
 * machine on another network does not. No code here causes it, so no test here can fail because of it.
 *
 * What the second case shows is what the app does with any save the network holds: it lives only in this page's
 * memory, so leaving the page loses the note and nothing says so.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { LinkedNote } from "../features/console/files/useLinkedNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
let mockFlags: string[] = [];
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  const client = { query: async () => null, watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: () => () => {} }) };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => client };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useLinkedNote } from "../features/console/files/useLinkedNote";
import { NOTE_UX_FLAG } from "../features/console/files/noteUx";

const HERE = "study/monday.md";
const MADE = "study/Romans 8.md";
const at = (fn: string) => `functions/files:${fn}`;

let bucket: Map<string, string>;
/** Held: the browser has the request and has not sent it. */
let held: boolean;
let asked: string[];
let browser: FileBrowser;
let linked: LinkedNote;
let unmount: (() => void) | null = null;

beforeEach(() => {
  mockFlags = [NOTE_UX_FLAG];
  bucket = new Map([[HERE, "see [[Romans 8]]\n"]]);
  held = true;
  asked = [];
  const row = { visibility: "private", inherited: "private", exception: false, readOnly: false };
  actions[at("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const inside = [...bucket.keys()].filter((key) => path === "study" && key.startsWith("study/"));
    const entries = path === ""
      ? [{ kind: "folder", name: "study", path: "study", ...row }]
      : inside.map((key) => ({ kind: "file", name: key.slice("study/".length), path: key, ...row }));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  actions[at("notePaths")] = async () => ({ kind: "notePaths", paths: [...bucket.keys()] });
  actions[at("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    return { path, text: bucket.get(path) ?? "", etag: `e:${path}`, ...row };
  };
  actions[at("writeNote")] = async (args: never) => {
    const { path, text } = args as { path: string; text: string };
    asked.push(path);
    if (held) return await new Promise(() => {});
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

async function open() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    linked = useLinkedNote({ files: browser, from: browser.notFound ?? browser.editor.path, allowed: true });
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

const pressLink = async () => {
  act(() => linked.press?.("Romans 8"));
  await settle();
  // The press got as far as asking for the write, so a failure below is about what follows it.
  expect(asked).toEqual([MADE]);
};

const said = () => [browser.notice, ...browser.toasts.map((toast) => toast.message)].filter(Boolean).join(" ");

test("control: a write that is sent at once makes the note and opens it", async () => {
  held = false;
  await open();
  await pressLink();
  expect(bucket.has(MADE)).toBe(true);
  expect(browser.editor.path).toBe(MADE);
});

test("a save still unsent when the page is left is made on return, or the page says it was not", async () => {
  await open();
  await pressLink();
  unmount?.();
  held = false;
  await open();
  expect({ made: bucket.has(MADE), said: /Romans 8/.test(said()) }).not.toEqual({ made: false, said: false });
});
