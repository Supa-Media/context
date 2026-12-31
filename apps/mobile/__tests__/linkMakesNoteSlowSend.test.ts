/**
 * @jest-environment jsdom
 */

/**
 * SUPA-416: a linked note's save that the network holds, with the page left before it is answered. Without the fix
 * the save lives only in the page's memory and the note is never made. With it, the press is on the device before it
 * is sent, and is sent again on return with the same press time, so the server makes the note once.
 *
 * Sabotage, confirmed: with the flag off (the old path), the "left while held" case fails.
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
/** What `study/` says its notes are shared with. */
let studyDefault: string;
// This stand-in serves the legacy bucket tree through the actions below.
jest.mock("../features/console/files/fileBrowser/visibleNotePaths", () => ({ visibleNotePaths: async () => null }));

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  const client = { query: async () => null, watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: () => () => {} }) };
  return { useAction: record, useMutation: record, useQuery: (ref: never) => (getFunctionName(ref) === "functions/featureFlags:myFlags" ? mockFlags : undefined), useQueries: () => ({}), useConvex: () => client };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useLinkedNote } from "../features/console/files/useLinkedNote";
import { setCurrentAccount } from "../features/offline/account";
import { LINKED_CREATE_FLAG, linkedSending } from "../features/offline/linkedCreate";

const HERE = "study/monday.md";
const MADE = "study/Romans 8.md";
const at = (fn: string) => `functions/files:${fn}`;

let bucket: Map<string, string>;
/** Held: the browser has the request and has not sent it. */
let held: boolean;
let asked: string[];
/** The press time each send carried. */
let presses: (number | undefined)[];
let browser: FileBrowser;
let linked: LinkedNote;
let unmount: (() => void) | null = null;

beforeEach(() => {
  mockFlags = [LINKED_CREATE_FLAG];
  linkedSending.reload();
  window.localStorage.clear();
  setCurrentAccount("ana");
  presses = [];
  bucket = new Map([[HERE, "see [[Romans 8]]\n"]]);
  held = true;
  asked = [];
  studyDefault = "private";
  const row = { visibility: "private", inherited: "private", exception: false, readOnly: false };
  actions[at("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const inside = [...bucket.keys()].filter((key) => path === "study" && key.startsWith("study/"));
    const entries = path === ""
      ? [{ kind: "folder", name: "study", path: "study", ...row }]
      : inside.map((key) => ({ kind: "file", name: key.slice("study/".length), path: key, ...row }));
    return { path, folderDefault: path === "study" ? studyDefault : "private", truncated: false, manifestUsable: true, entries };
  };
  actions[at("notePaths")] = async () => ({ kind: "notePaths", paths: [...bucket.keys()] });
  actions[at("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const text = bucket.get(path);
    if (text === undefined) {
      const { ConvexError } = require("convex/values") as typeof import("convex/values");
      throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    }
    return { path, text, etag: `e:${path}`, ...row };
  };
  actions[at("writeNote")] = async (args: never) => {
    const { path, text, pressedAt } = args as { path: string; text: string; pressedAt?: number };
    asked.push(path);
    presses.push(pressedAt);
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

test("control: a write that is sent at once makes the note and opens it", async () => {
  held = false;
  await open();
  await pressLink();
  expect(bucket.has(MADE)).toBe(true);
  expect(browser.editor.path).toBe(MADE);
});

test("a save still unsent when the page is left is made on return, with the same press", async () => {
  await open();
  await pressLink();
  expect(bucket.has(MADE)).toBe(false);
  unmount?.();
  // A reload: the page that was sending is gone, and only the device's queue is left.
  linkedSending.reload();
  held = false;
  await open();
  await settle();
  expect(bucket.has(MADE)).toBe(true);
  expect(asked).toEqual([MADE, MADE]);
  expect(typeof presses[0]).toBe("number");
  expect(presses[1]).toBe(presses[0]);
  // Once answered it is gone from the queue: another return sends nothing.
  unmount?.();
  await open();
  expect(asked).toHaveLength(2);
});

test("leaving and coming back in the same page does not send it a second time while the first is still out", async () => {
  await open();
  await pressLink();
  unmount?.();
  await open();
  await settle();
  expect(asked).toEqual([MADE]);
});

test("a press that was answered leaves nothing to send again", async () => {
  held = false;
  await open();
  await pressLink();
  unmount?.();
  await open();
  expect(asked).toHaveLength(1);
});

/** A press left unsent: the page is gone and only the device's queue is left. */
async function leftWhileHeld() {
  await open();
  await pressLink();
  unmount?.();
  linkedSending.reload();
  held = false;
}

test("two accounts on one device: a waiting press is never sent as the second, and goes once when its writer is back", async () => {
  await leftWhileHeld();
  setCurrentAccount("ben");
  await open();
  await settle();
  expect(asked).toEqual([MADE]);
  unmount?.();
  setCurrentAccount("ana");
  await open();
  await settle();
  expect(asked).toEqual([MADE, MADE]);
  expect(presses[1]).toBe(presses[0]);
});

test("rolled back with a press still waiting: it is sent, with its press", async () => {
  await leftWhileHeld();
  mockFlags = [];
  await open();
  await settle();
  expect(asked).toEqual([MADE, MADE]);
  expect(presses[1]).toBe(presses[0]);
  expect(bucket.has(MADE)).toBe(true);
});

test("in a folder held back to a group, which the once-only create cannot write, a press saves as before", async () => {
  studyDefault = "@leaders";
  held = false;
  await open();
  await pressLink();
  expect(presses).toEqual([undefined]);
  expect(bucket.has(MADE)).toBe(true);
});
