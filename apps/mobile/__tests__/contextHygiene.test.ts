/**
 * @jest-environment jsdom
 */

import { beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider } from "convex/react";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { api } from "@context/convex/_generated/api";
import { useLiveConsoleData } from "../features/console/useLiveConsoleData";
import * as cache from "../features/offline/cache";
import { ownedKeys, parseKey } from "../features/offline/keys";
import { openStore } from "../features/offline/store.web";
import type { ConsoleData } from "../features/console/types";
import type { OpenNote } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Leaving a context, and deleting an account, at the two hooks that do it.
 *
 * `forgetWorkspace`'s own comment says it is "for a context that was left,
 * revoked, or whose bucket was rebound", and nothing called it. So walking out
 * of somebody else's context left their notes — the ones they shared with you,
 * cached in your browser — readable on your machine indefinitely, with the
 * membership that justified holding them already gone. Deleting an account was
 * worse: every trace on the control plane, and a full copy of the notes still
 * in `localStorage`.
 *
 * Two properties are held here rather than one, and the second is the reason
 * this is not simply "clear on the way out":
 *
 *  - **A context that was left is forgotten**, and the contexts that were not
 *    are untouched. A leave that cleared everything would be a person losing
 *    their own offline copy because they walked out of a colleague's context.
 *  - **A leave the server refused clears nothing.** `leaveWorkspace` answers
 *    `{ left: false }` for a membership row it did not find, and wiping a cache
 *    on the strength of a request rather than an answer would throw away the
 *    offline copy of a context the person still has. The owner case is *not*
 *    this one and is worth naming, because a comment here used to claim it was:
 *    `leaveWorkspace` **throws** `OWNER_CANNOT_LEAVE` for an owner
 *    (`functions/workspaces.ts`), so nothing after the `await` runs at all.
 *    The behaviour is right either way — no clear happens — but the two
 *    reasons are different code paths, and a test that believed the wrong one
 *    would be proving the wrong thing.
 */

const WORKSPACES = [
  { workspaceId: "w1", slug: "nora", displayName: "nora", kind: "personal", role: "owner" },
  { workspaceId: "w2", slug: "lk", displayName: "LK", kind: "personal", role: "member" },
];

const QUERY_RESULTS: Record<string, unknown> = {
  [getFunctionName(api.functions.workspaces.listMyWorkspaces)]: WORKSPACES,
  [getFunctionName(api.functions.storage.getStorageBinding)]: null,
  [getFunctionName(api.functions.grants.listGrants)]: [],
  [getFunctionName(api.functions.workspaces.listMembers)]: [],
  [getFunctionName(api.functions.invitations.listInvitations)]: [],
};

/** What the control plane answered, and what it was asked. */
let leaveAnswer: { left: boolean } = { left: true };
/** Set instead of `leaveAnswer` when the server refuses by throwing. */
let leaveThrows: unknown = null;
let mutationsCalled: string[] = [];

function fakeConvexClient() {
  const watchFor = (query: unknown) => {
    const result = QUERY_RESULTS[getFunctionName(query as never)];
    return {
      localQueryResult: () => result,
      onUpdate: () => () => {},
      journal: () => undefined,
    };
  };
  return {
    watchQuery: watchFor,
    watchPaginatedQuery: watchFor,
    mutation: async (ref: unknown) => {
      const name = getFunctionName(ref as never);
      mutationsCalled.push(name);
      if (name === getFunctionName(api.functions.workspaces.leaveWorkspace)) {
        if (leaveThrows !== null) throw leaveThrows;
        return leaveAnswer;
      }
      return undefined;
    },
    // Never settles: `useFileBrowser` fires `listFiles` on mount and a
    // resolved `undefined` would send it down a path this file is not about.
    action: () => new Promise(() => {}),
    connectionState: () => ({ isWebSocketConnected: true }),
  } as never;
}

function note(path: string): OpenNote {
  return {
    path,
    text: "shared with you, and cached here",
    etag: "e1",
    visibility: "team",
    inherited: "team",
    exception: false,
    readOnly: false,
  };
}

/**
 * Two contexts' worth of records on the device.
 *
 * Stamped `Date.now()` rather than a literal: `useOfflineNotes` runs `sweep`
 * once the queue has hydrated, and a record seeded at time 0 would be dropped
 * by the age bound before any assertion could tell the difference between that
 * and a leave.
 */
async function seedBothContexts() {
  const store = openStore();
  const now = Date.now();
  await cache.putNote(store, "private", "w1", note("1-projects/mine.md"), now);
  await cache.putNote(store, "private", "w2", note("1-projects/theirs.md"), now);
  await cache.putListing(
    store, "private",
    "w2",
    { path: "", folderDefault: "team", entries: [], truncated: false, manifestUsable: true },
    now,
  );
  await cache.putDraft(store, "w2", {
    path: "1-projects/theirs.md",
    text: "typed into somebody else's context",
    baseEtag: "e1",
    savedAt: now,
  });
}

function allKeys(): string[] {
  const found: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (key !== null) found.push(key);
  }
  return found;
}

// On the disk, or among the copies this tab holds in memory (`tabCopies.ts`).
const keysFor = async (workspaceId: string) =>
  [...new Set([...allKeys(), ...(await openStore().keys())])].filter((key) => parseKey(key)?.workspaceId === workspaceId);

/**
 * Nothing this context held was taken.
 *
 * A subset check rather than `toEqual`, and the difference is the whole point
 * of these two tests: they are about a clear that must **not** happen, so what
 * has to hold is that every key survived. Mounting the console legitimately
 * *adds* one — `useRememberedContexts` writes the context list down for a cold
 * start with no network — and an exact comparison read that addition as a
 * failure of a rule it has nothing to do with. What a removal looks like is
 * unchanged, and `keysFor(...).toEqual([])` two tests up still pins the clear
 * that is supposed to happen.
 */
async function expectNothingCleared(before: readonly string[], workspaceId: string): Promise<void> {
  const after = new Set(await keysFor(workspaceId));
  for (const key of before) expect([...after]).toContain(key);
}

/** Mount the live hook and hand back the console data plus a way to act on it. */
function mountConsole(): { data: () => ConsoleData; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  let latest: ConsoleData | null = null;

  function Probe() {
    latest = useLiveConsoleData();
    return null;
  }

  act(() => {
    root.render(
      createElement(ConvexProvider, { client: fakeConvexClient() }, createElement(Probe)),
    );
  });

  return {
    data: () => latest!,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

async function settle() {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  window.localStorage.clear();
  leaveAnswer = { left: true };
  leaveThrows = null;
  mutationsCalled = [];
});

/* -------------------------------------------------------------------------- */

describe("leaving a context", () => {
  test("takes that context's copies off the device", async () => {
    await seedBothContexts();
    expect((await keysFor("w2")).length).toBeGreaterThan(0);

    const app = mountConsole();
    await act(async () => {
      await app.data().leaveContext?.("w2");
    });
    await settle();

    expect(await keysFor("w2")).toEqual([]);
    app.unmount();
  });

  test("and leaves every other context alone", async () => {
    await seedBothContexts();

    const app = mountConsole();
    await act(async () => {
      await app.data().leaveContext?.("w2");
    });
    await settle();

    expect((await keysFor("w1")).length).toBeGreaterThan(0);
    app.unmount();
  });

  test("a leave the server refused clears nothing", async () => {
    /*
      `{ left: false }` is what `leaveWorkspace` answers for a membership row it
      did not find — a context already left in another tab, or a membership an
      owner removed while this console was open. Clearing on the request rather
      than on the answer would throw away the offline copy of a context the
      person still has.

      Not the owner case: that one throws `OWNER_CANNOT_LEAVE` and never
      returns a value at all. It is covered separately below.
    */
    leaveAnswer = { left: false };
    await seedBothContexts();
    const before = (await keysFor("w2")).sort();

    const app = mountConsole();
    await act(async () => {
      await app.data().leaveContext?.("w2");
    });
    await settle();

    await expectNothingCleared(before, "w2");
    app.unmount();
  });

  test("an owner's leave throws, and still clears nothing", async () => {
    /*
      The case the comment above used to attribute to `{ left: false }`.
      `leaveWorkspace` throws `OWNER_CANNOT_LEAVE` rather than answering, so
      `forgetContextCopies` is never reached — which is the right outcome by a
      different route, and is worth a test precisely because the route was
      described wrongly and nothing would have noticed.

      The rejection is deliberately not caught here: `leaveContext` re-throws,
      and the rail's `void data.leaveContext?.(id)` is where it lands. That is
      pre-existing and is a separate fix; what is pinned here is the cache.
    */
    leaveThrows = new ConvexError({
      code: "OWNER_CANNOT_LEAVE",
      message: "You own this context, so leaving would orphan it.",
    });
    await seedBothContexts();
    const before = (await keysFor("w1")).sort();

    const app = mountConsole();
    await act(async () => {
      await expect(app.data().leaveContext?.("w1")).rejects.toThrow();
    });
    await settle();

    await expectNothingCleared(before, "w1");
    app.unmount();
  });

  test("the answer the caller gets is still the server's", async () => {
    // The rail navigates on this. A clear that swallowed or reshaped the
    // result would be a hygiene step deciding what the console does next.
    await seedBothContexts();
    const app = mountConsole();
    let answer: { left: boolean } | undefined;
    await act(async () => {
      answer = await app.data().leaveContext?.("w2");
    });
    expect(answer).toEqual({ left: true });
    app.unmount();
  });
});

/* -------------------------------------------------------------------------- */

describe("deleting an account", () => {
  test("leaves nothing of any context on the device", async () => {
    await seedBothContexts();

    const app = mountConsole();
    await act(async () => {
      await app.data().deleteAccount?.();
    });
    await settle();

    expect(ownedKeys(allKeys())).toEqual([]);
    app.unmount();
  });

  test("and the control plane is still asked first", async () => {
    // Anti-vacuity: an empty store would satisfy the assertion above whether or
    // not the deletion ran at all.
    await seedBothContexts();

    const app = mountConsole();
    await act(async () => {
      await app.data().deleteAccount?.();
    });

    expect(mutationsCalled).toContain(getFunctionName(api.functions.account.deleteAccount));
    app.unmount();
  });
});
