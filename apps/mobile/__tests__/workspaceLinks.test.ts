/**
 * @jest-environment jsdom
 */

/**
 * An owner's share links, read and changed in the workspace object (`features/console/shares/useWorkspaceLinks.ts`).
 *
 * SABOTAGE: return `[]` while the object does not answer, and "not known" fails; drop the second ask, and "between two
 * sockets" fails; drop the guard in `setScope`, and "a link is never said to have ended" fails.
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockTopic: { served: boolean; pending?: boolean; rows: unknown; run: (op: string, args: unknown) => Promise<unknown> };
const mockAsked: unknown[] = [];
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: (...args: unknown[]) => {
    mockAsked.push(args);
    return mockTopic;
  },
}));

import { AccessRefusal } from "../features/access/objectAccess";
import { toFileError } from "../features/console/files/browser";
import { useShareScope } from "../features/console/files/fileBrowser/useShareScope";
import { createPublications } from "../features/console/files/publications";
import { useShares } from "../features/console/shares/useShares";
import { ASK_AGAIN_MS, useWorkspaceLinks, type WorkspaceLinks } from "../features/console/shares/useWorkspaceLinks";

const HELD = {
  shareId: "s1", token: "cst1.w1.x", audience: "anyone", recipient: null, entryKind: "note", entryPath: "plan.md", sharedBy: "u1", createdAt: 5,
  expiresAt: null, title: "Plan", showTitle: true, slug: null, collecting: false, collected: 0, cap: 500,
};

function mounted<T>(hook: () => T): T {
  let value: T;
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(() => { value = hook(); return null; })));
  act(() => root.unmount());
  return value!;
}

beforeEach(() => {
  mockAsked.length = 0;
  mockTopic = { served: true, pending: false, rows: [HELD], run: async () => ({ link: HELD }) };
});

describe("the list", () => {
  test("is the object's, in the words the screens draw", () => {
    mockTopic.rows = [HELD, { ...HELD, shareId: "s2", audience: "members", title: null, slug: "intake" }, { ...HELD, shareId: "s3", audience: "named", recipient: "@noor" }, { ...HELD, shareId: "s4", audience: "named", recipient: "noor@example.com" }];
    const links = mounted(() => useWorkspaceLinks("w1")).links!;
    expect(mockAsked[0]).toEqual(["workspace", "w1", "share_links"]);
    expect(links.map(({ audience, recipient }) => [audience, recipient])).toEqual([
      ["anyone", "Anyone with the link"], ["members", "Anyone with access"], ["name", "@noor"], ["email", "noor@example.com"],
    ]);
    expect(links[1]).toMatchObject({ slug: "intake", titleInPreview: true });
    expect(links[1]).not.toHaveProperty("previewTitle");
  });

  test("not known is never none", () => {
    mockTopic = { ...mockTopic, served: false, pending: true, rows: undefined };
    expect(mounted(() => useWorkspaceLinks("w1")).links).toBeUndefined();
    expect(mounted(() => useShares({ workspaceId: "w1" as never, role: "owner" }))).toMatchObject({ loading: true, failure: null });
    mockTopic.pending = false;
    expect(mounted(() => useShares({ workspaceId: "w1" as never, role: "owner" }))).toMatchObject({ loading: false, failure: { headline: expect.any(String) } });
  });

  test("is asked for by an owner alone", () => {
    const view = mounted(() => useShares({ workspaceId: "w1" as never, role: "editor" }));
    expect(mockAsked).toEqual([["workspace", null, "share_links"]]);
    expect(view.actions).toBeUndefined();
  });
});

describe("a change", () => {
  test("a refusal is a sentence, and an unknown one never its code", async () => {
    for (const [code, words] of [["not_team_visible", "Your team cannot read that note"], ["taken", "already points at another link"], ["timeout", "couldn't be reached"]]) {
      mockTopic.run = async () => { throw new AccessRefusal(code); };
      const error = await mounted(() => useWorkspaceLinks("w1")).make({ path: "plan.md", audience: "anyone" }).then(() => null, toFileError);
      expect(error?.message).toContain(words);
    }
  });

  test("one that falls between two sockets is asked once more", async () => {
    jest.useFakeTimers();
    let asked = 0;
    mockTopic.run = async () => {
      asked += 1;
      if (asked === 1) throw new AccessRefusal("not_served");
      return { link: HELD };
    };
    const made = mounted(() => useWorkspaceLinks("w1")).make({ path: "plan.md", audience: "anyone" });
    await jest.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    jest.useRealTimers();
    expect((await made).shareId).toBe("s1");
  });

  test("ending a link that is already gone is done, and a bad name is never sent", async () => {
    const sent: string[] = [];
    mockTopic.run = async (op) => { sent.push(op); throw new AccessRefusal("not_found"); };
    const links = mounted(() => useWorkspaceLinks("w1"));
    await links.end("s1");
    expect(toFileError(await links.name("s1", "Bad Name").catch((error: unknown) => error)).message).toContain("lowercase");
    expect(sent).toEqual(["share_link_end"]);
  });
});

describe("closing a note that has a public link", () => {
  async function close(shares: unknown) {
    const done: string[] = [];
    const notices: string[] = [];
    const links = { end: async () => void done.push("end"), make: async () => null } as unknown as WorkspaceLinks;
    const { setScope } = mounted(() => useShareScope({
      links, sharesRef: { current: shares }, listingsRef: { current: {} }, publications: createPublications(), workspaceId: "w1",
      setNotice: (words: string) => void notices.push(words),
      setVisibility: async () => { done.push("narrow"); return true; },
      runShare: async (work: () => Promise<unknown>) => { await work(); return true; },
    } as never));
    await act(async () => {
      setScope("plan.md", "file", "anyone", "private");
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    return { done, notices };
  }

  test("a link is never said to have ended while the list is not known", async () => {
    expect(await close(undefined)).toEqual({ done: [], notices: [expect.stringContaining("nothing changed")] });
    expect((await close([{ shareId: "s1", audience: "anyone", entryPath: "plan.md" }])).done).toEqual(["end", "narrow"]);
  });
});
