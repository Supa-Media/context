/**
 * @jest-environment jsdom
 */

/**
 * Copy link pressed right after "Create link" copies the public link (Dev, 2026-12-26).
 *
 * The share dialog puts Copy link back as soon as "Create link" is pressed, while the link is still being made. It
 * copied the workspace link then, so the person it was sent to got a sign-in page.
 *
 * SABOTAGE: drop the `publications.settled` wait in `copyShareLink`, and the first two tests fail. Drop `forget` in
 * `setScope`, and "taken back" fails.
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import { createPublications } from "../features/console/files/publications";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockActions: Record<string, (args: never) => Promise<unknown>> = {};
const mockCalls: string[] = [];
const mockBound: Record<string, (args: never) => Promise<unknown>> = {};
const mockCopied: string[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    mockBound[name] ??= (args: never) => {
      mockCalls.push(name);
      return (mockActions[name] ?? (async () => null))(args);
    };
    return mockBound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
jest.mock("../features/console/shares/useWorkspaceLinks", () => {
  const nothing = async () => {};
  const held = { links: [], pending: false, end: nothing, name: nothing, collect: nothing, make: async (link: { audience: string }) => {
    mockCalls.push(link.audience);
    return (mockActions[link.audience] ?? (async () => null))(link as never);
  } };
  return { useWorkspaceLinks: () => held };
});
jest.mock("../features/design/clipboard", () => ({
  writeClipboard: async () => true,
  copyDeferred: async (produce: () => Promise<string | null>) => {
    const text = await produce();
    if (text !== null) mockCopied.push(text);
    return { ok: text !== null, text };
  },
}));

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const NOTE = "projects/plan.md";
const TOKEN = "a".repeat(64);
const LINK = "anyone";
const TEAM = "members";
const MADE = { token: TOKEN, previewTitle: "Plan", titleInPreview: true };

let browser: FileBrowser;

function mount(): void {
  const root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", slug: "ada", canEdit: true, isOwner: true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
}

beforeEach(() => {
  mockCalls.length = 0;
  mockCopied.length = 0;
  for (const key of Object.keys(mockActions)) delete mockActions[key];
  mockActions["functions/files:listFiles"] = async () => ({ path: "", folderDefault: "team", entries: [], truncated: false, manifestUsable: true });
  mockActions[LINK] = async () => MADE;
});

describe("Copy link while the public link is being made", () => {
  test("waits, then copies the link that opens without signing in", async () => {
    let finish: (value: unknown) => void = () => {};
    const slow = new Promise((resolve) => (finish = resolve));
    mockActions[LINK] = async () => slow;
    mount();
    let copy: Promise<unknown> = Promise.resolve();
    await act(async () => {
      browser.setScope(NOTE, "file", "team", "anyone");
      copy = browser.copyShareLink({ kind: "team", path: NOTE });
      await Promise.resolve();
    });
    expect(mockCopied).toEqual([]);
    await act(async () => {
      finish(MADE);
      await copy;
    });
    expect(mockCopied).toHaveLength(1);
    expect(mockCopied[0]).toContain(`/s/Plan-${TOKEN}`);
    expect(mockCalls).not.toContain(TEAM);
  });

  test("a link that was refused copies nothing, and says so", async () => {
    mockActions[LINK] = async () => {
      throw new Error("no");
    };
    mount();
    let answer: { ok: boolean; message: string | null } | undefined;
    await act(async () => {
      browser.setScope(NOTE, "file", "team", "anyone");
      answer = await browser.copyShareLink({ kind: "team", path: NOTE });
    });
    expect(answer?.ok).toBe(false);
    expect(answer?.message).toContain("wasn't created");
    expect(mockCopied).toEqual([]);
    expect(mockCalls).not.toContain(TEAM);
  });

  test("one taken back is not published again by Copy link", async () => {
    mount();
    await act(async () => {
      browser.setScope(NOTE, "file", "team", "anyone");
      browser.setScope(NOTE, "file", "anyone", "team");
      await browser.copyShareLink({ kind: "team", path: NOTE });
    });
    expect(mockCopied[0]).not.toContain("/s/");
    expect(mockCalls).toContain(TEAM);
  });

  test("a note nobody made public still copies the workspace link", async () => {
    mount();
    await act(async () => {
      await browser.copyShareLink({ kind: "team", path: NOTE });
    });
    expect(mockCopied[0]).not.toContain("/s/");
    expect(mockCalls).not.toContain(LINK);
  });
});

describe("what is remembered", () => {
  test("the share list takes over once it shows the link", async () => {
    const held = createPublications();
    held.start(NOTE, Promise.resolve(true));
    expect(await held.settled(NOTE)).toBe("public");
    held.seen(new Set([NOTE]));
    expect(await held.settled(NOTE)).toBeNull();
  });

  test("taken back while a copy waits is not public", async () => {
    const held = createPublications();
    let finish: (landed: boolean) => void = () => {};
    held.start(NOTE, new Promise((resolve) => (finish = resolve)));
    const answer = held.settled(NOTE);
    held.forget(NOTE);
    finish(true);
    expect(await answer).toBeNull();
  });
});
