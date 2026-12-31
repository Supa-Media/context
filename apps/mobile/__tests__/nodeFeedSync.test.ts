/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ManifestPage } from "../features/offline/mirrorSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A device that keeps a copy catches up when its context's head in the tree's
 * change log moves (`useNodeFeed.ts`), and stops its five-minute pass for a
 * context the feed reaches (phase 6 of the Convex tree).
 *
 * A moved head is a pass of that context alone, at most once per
 * `FEED_PASS_FLOOR_MS` (`feedPasses.ts`, whose own test holds the timing).
 *
 * Sabotage: dropping the `feedKey` effect fails "a head that moves is a pass";
 * passing every context to the feed's pass fails "only the context that moved";
 * dropping the foreground `sync()` fails "coming back to the app"; dropping the
 * `background` branch fails "the tree signal waits"; treating `own` as
 * background fails "a person's own change";
 * dropping the `fedRef` check in `tick` fails "no timed pass while fed".
 */

jest.mock("../features/offline/mirrorStore", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { memoryMirrorStore } = require("../features/offline/mirrorStoreCore");
  const store = memoryMirrorStore();
  return { openMirrorStore: async () => store, mirrorSupported: () => true };
});
jest.mock("../features/offline/reachability", () => ({
  useReachability: () => "online",
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { FEED_PASS_FLOOR_MS } = require("../features/offline/feedPasses") as typeof import("../features/offline/feedPasses");
const { AppState } = require("react-native") as typeof import("react-native");
const { requestMirrorRefresh, onMirrorListed } = require("../features/offline/mirrorEvents") as typeof import("../features/offline/mirrorEvents");
const { setCleanUpOwed } = require("../features/offline/savedCopies") as typeof import("../features/offline/savedCopies");
const { serverTree } = require("../features/offline/serverTree") as typeof import("../features/offline/serverTree");
const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
const { useMirrorSync, MIRROR_INTERVAL_MS, TREE_SIGNAL_FLOOR_MS } = require("../features/offline/useMirrorSync") as typeof import("../features/offline/useMirrorSync");
/* eslint-enable @typescript-eslint/no-require-imports */

/** A head whose gateway says when access moved (`objectHeads.ts` `accessOf`): the same access, whatever changed. */
const TOLD = (change: string) => `object:${change.padStart(32, "0")}${"a".repeat(32)}`;

async function settle(rounds = 40) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  });
}

let walks = 0;
let walked: string[] = [];
const actions = {
  gatewayChanges: async () => { throw new Error("no marker was given"); },
  gatewayTree: async ({ workspaceId }: { workspaceId: string }): Promise<ManifestPage> => {
    walks += 1;
    walked.push(workspaceId);
    return { entries: [], folders: [{ path: "", visibility: "private" }], cursor: null, truncated: false, manifestUsable: true };
  },
  readNotes: async () => ({ results: [] }),
};
let contexts = [{ workspaceId: "w1", role: "owner" }];

beforeEach(() => {
  walks = 0;
  walked = [];
  contexts = [{ workspaceId: "w1", role: "owner" }];
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(feed: () => ReadonlyMap<string, string> | undefined) {
  function Harness() {
    useMirrorSync({ contexts, actions, feed: feed() });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await settle();
  return {
    rerender: async () => {
      await act(async () => root.render(createElement(Harness)));
      await settle();
    },
    unmount: async () => act(async () => root.unmount()),
  };
}

describe("the feed drives the device copy", () => {
  test("a head that moves is a pass; one that stays is not", async () => {
    let feed = new Map([["w1", TOLD("1")]]);
    const harness = await mount(() => feed);
    const afterMount = walks;
    expect(afterMount).toBeGreaterThan(0);
    await harness.rerender();
    expect(walks).toBe(afterMount);
    feed = new Map([["w1", TOLD("2")]]);
    await harness.rerender();
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS);
    });
    await settle();
    expect(walks).toBeGreaterThan(afterMount);
    await harness.unmount();
  });

  test("only the context that moved, and not before the floor", async () => {
    contexts = [
      { workspaceId: "w1", role: "owner" },
      { workspaceId: "w2", role: "owner" },
    ];
    let feed = new Map([
      ["w1", TOLD("1")],
      ["w2", TOLD("3")],
    ]);
    const harness = await mount(() => feed);
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS);
    });
    await settle();
    walked = [];
    feed = new Map([
      ["w1", TOLD("1")],
      ["w2", TOLD("4")],
    ]);
    await harness.rerender();
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS - 1);
    });
    await settle();
    expect(walked).toEqual([]);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await settle();
    expect(walked.length).toBeGreaterThan(0);
    expect(new Set(walked)).toEqual(new Set(["w2"]));
    await harness.unmount();
  });

  test("opening the app, and coming back to it, lists at once, inside the floor", async () => {
    const listeners: ((state: string) => void)[] = [];
    const spy = jest.spyOn(AppState, "addEventListener").mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: () => listeners.splice(listeners.indexOf(listener), 1) };
    }) as never);
    const say = async (state: string) => {
      await act(async () => [...listeners].forEach((listener) => listener(state)));
      await settle();
    };
    const harness = await mount(() => new Map([["w1", TOLD("1")]]));
    // Opened: no time has passed at all.
    expect(walks).toBe(1);
    await say("background");
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    expect(walks).toBe(1);
    await say("active");
    expect(walks).toBe(2);
    await harness.unmount();
    spy.mockRestore();
  });

  test("the tree signal waits for the floor; opening a context and a person's own change do not", async () => {
    // The store is this file's own, and the tests above listed it on a clock moved ahead: an older listing is refused.
    jest.setSystemTime(Date.now() + 24 * 60 * 60_000);
    const harness = await mount(() => new Map([["w1", TOLD("1")]]));
    // The first head is listed once more after a minute (`PROMPT_FLOOR_MS`): let that pass, then start again.
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS);
    });
    await settle();
    walks = 1;
    let listed = 0;
    const stop = onMirrorListed(() => (listed += 1));
    expect(walks).toBe(1);
    const ask = async (request: { background?: boolean; own?: boolean }) => {
      await act(async () => requestMirrorRefresh("w1", request));
      await settle();
    };
    await ask({ background: true });
    await ask({ background: true });
    expect(walks).toBe(1);
    await ask({ own: true });
    expect(walks).toBe(2);
    // What Home redraws from.
    expect(listed).toBe(1);
    await ask({});
    expect(walks).toBe(3);
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS - 1);
    });
    await settle();
    expect(walks).toBe(3);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await settle();
    expect(walks).toBeGreaterThan(3);
    stop();
    await harness.unmount();
  });

  test("while a clean-up of saved copies is owed, the list comes from the server, and an own change asks for none", async () => {
    setCleanUpOwed(true);
    requestMirrorRefresh("w1"); // Before anything listens, as a cold start does.
    const harness = await mount(() => new Map([["w1", TOLD("1")]]));
    try {
      expect(walks).toBe(1);
      const later = async () => {
        await act(async () => {
          jest.advanceTimersByTime(TREE_SIGNAL_FLOOR_MS);
        });
        await settle();
      };
      await later();
      const before = walks;
      await act(async () => requestMirrorRefresh("w1", { own: true }));
      await settle();
      await later();
      expect(walks).toBe(before);
      await act(async () => requestMirrorRefresh("w1"));
      await settle();
      expect(walks).toBe(before + 1);
      expect(serverTree("private", "w1", currentEpoch())).not.toBeNull();
    } finally {
      await harness.unmount();
      setCleanUpOwed(false);
    }
  });

  test("no timed pass while every context is fed; the timed pass stays for one that is not", async () => {
    let feed: ReadonlyMap<string, string> = new Map([["w1", TOLD("1")]]);
    const harness = await mount(() => feed);
    // The head first seen at mount is a pass of its own once the floor ends.
    await act(async () => {
      jest.advanceTimersByTime(FEED_PASS_FLOOR_MS);
    });
    await settle();
    const settled = walks;
    await act(async () => {
      jest.advanceTimersByTime(MIRROR_INTERVAL_MS + 1);
    });
    await settle();
    expect(walks).toBe(settled);

    feed = new Map();
    await harness.rerender();
    const unfed = walks;
    await act(async () => {
      jest.advanceTimersByTime(MIRROR_INTERVAL_MS + 1);
    });
    await settle();
    expect(walks).toBeGreaterThan(unfed);
    await harness.unmount();
  });
});
