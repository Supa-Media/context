/**
 * THE FORGET.TS WIRING OF PAGE-RETURN MEMORY (SUPA-527): sign-out, account switch, leaving a workspace and departed
 * workspaces clear the kept drafts, last Mail place and scroll offsets through the real offline clear paths, not
 * only through direct `forgetPageReturn*` calls. t-946 QA finding 2: the old test passed through `endSession`'s epoch
 * bump alone, so dropping the calls from `forgetInMemory`, `clearContext` or `forgetDepartedContexts` would not fail.
 *
 * The epoch is held still here on purpose: with `endSession` a no-op, the only thing that can clear the kept state
 * on sign-out and account switch is the `forgetPageReturn()` / `forgetPageScrolls()` call inside `forgetInMemory`.
 * Workspace leave and departed workspaces never end the session, so their tests fail the same way if their calls go.
 *
 * SABOTAGE: remove `forgetPageReturn()` from `forgetInMemory` and the sign-out and account-switch tests fail; remove
 * `forgetPageReturnOf` from `clearContext` and the leaving test fails; remove `forgetPageReturnExcept` from
 * `forgetDepartedContexts` and the departed test fails; remove any `forgetPageScrolls()` and the `leftAt` assertions
 * fail.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";

/**
 * The store `forget.ts` opens. `mock`-prefixed because the factory below reads it, as `offlineForget.test.ts` does.
 */
let mockOpened: KeyValueStore;

jest.mock("../features/offline/store", () => ({
  openStore: () => mockOpened,
}));

/** A stable epoch: `endSession` no longer hides whether `forgetInMemory` itself cleared the page memory. */
jest.mock("../features/offline/epoch", () => ({
  currentEpoch: () => 0,
  currentTypingEpoch: () => 0,
  endSession: () => 0,
}));

import { MAIL_HOME, type MailAddress } from "../../../packages/mail/screens/page/mailAddress";
import { forgetPageReturn, pageReturnFor } from "../features/console/pageReturnMemory";
import { forgetPageScrolls, leftAt, rememberScroll } from "../features/console/panes/browsePane/pageScroll";
import { onForgetPages } from "../features/sdk/forgetPages";
import { forgetContextCopies, forgetDepartedContexts, forgetLocalCopies, forgetSavedCopies } from "../features/offline/forget";

const READER = "@ada";
const NOTE_STAMP = "e1\u001f5";

function emptyStore(): KeyValueStore {
  const held = new Map<string, string>();
  return {
    durable: true,
    get: async (key) => held.get(key) ?? null,
    set: async (key, value) => {
      held.set(key, value);
    },
    remove: async (key) => {
      held.delete(key);
    },
    keys: async () => [...held.keys()],
  };
}

const address = (thread: string): MailAddress => ({ ...MAIL_HOME, thread });

function seed(workspaceId: string) {
  const page = pageReturnFor(workspaceId, "private", READER);
  page.keepDrafts({ "chat:c1": { subject: "", words: `draft in ${workspaceId}` } });
  page.keepScroll("note:a.md", 240, NOTE_STAMP);
  page.keepAddress(address(`t_${workspaceId}`));
  return page;
}

function expectCleared(page: ReturnType<typeof pageReturnFor>, workspaceId: string): void {
  expect(page.drafts()).toBeNull();
  expect(page.scroll("note:a.md", NOTE_STAMP)).toBeNull();
  expect(page.address()).toBeNull();
  // A fresh handle for the same reader and workspace sees nothing either.
  const fresh = pageReturnFor(workspaceId, "private", READER);
  expect(fresh.drafts()).toBeNull();
  expect(fresh.scroll("note:a.md", NOTE_STAMP)).toBeNull();
  expect(fresh.address()).toBeNull();
  // And the handle made before the clear writes nothing after it.
  page.keepDrafts({ "chat:c1": { subject: "", words: "late" } });
  page.keepScroll("note:a.md", 400, NOTE_STAMP);
  page.keepAddress(address("t_late"));
  expect(page.drafts()).toBeNull();
  expect(page.scroll("note:a.md", NOTE_STAMP)).toBeNull();
  expect(page.address()).toBeNull();
}

beforeEach(() => {
  mockOpened = emptyStore();
  forgetPageReturn();
  forgetPageScrolls();
});

afterEach(() => {
  forgetPageReturn();
  forgetPageScrolls();
});

test("signing out clears kept page state and page scroll offsets through forgetInMemory", async () => {
  const page = seed("w-local");
  rememberScroll("inbox/a.md", 120);
  expect(leftAt("inbox/a.md")).toBe(120);
  expect(await forgetLocalCopies()).toEqual({ verdict: "cleared" });
  expectCleared(page, "w-local");
  expect(leftAt("inbox/a.md")).toBe(0);
});

test("switching account clears kept page state and page scroll offsets through forgetInMemory", async () => {
  const page = seed("w-switch");
  rememberScroll("inbox/b.md", 90);
  expect(leftAt("inbox/b.md")).toBe(90);
  expect(await forgetSavedCopies()).toEqual({ verdict: "cleared" });
  expectCleared(page, "w-switch");
  expect(leftAt("inbox/b.md")).toBe(0);
});

test("leaving a workspace clears only its kept page state and the page scroll offsets", async () => {
  const left = seed("w-left");
  const kept = seed("w-kept");
  rememberScroll("inbox/c.md", 80);
  expect(await forgetContextCopies("w-left")).toEqual({ verdict: "cleared" });
  expectCleared(left, "w-left");
  // Another workspace's kept pages are untouched by leaving this one.
  expect(kept.drafts()).toEqual({ "chat:c1": { subject: "", words: "draft in w-kept" } });
  expect(kept.scroll("note:a.md", NOTE_STAMP)).toBe(240);
  expect(kept.address()).toEqual(address("t_w-kept"));
  expect(leftAt("inbox/c.md")).toBe(0);
});

test("departed workspaces lose their kept page state and page scroll offsets; known ones keep theirs", async () => {
  const gone = seed("w-gone");
  const here = seed("w-here");
  rememberScroll("inbox/d.md", 60);
  expect(await forgetDepartedContexts(["w-here"])).toEqual({ verdict: "cleared" });
  expectCleared(gone, "w-gone");
  expect(here.drafts()).toEqual({ "chat:c1": { subject: "", words: "draft in w-here" } });
  expect(here.scroll("note:a.md", NOTE_STAMP)).toBe(240);
  expect(here.address()).toEqual(address("t_w-here"));
  expect(leftAt("inbox/d.md")).toBe(0);
});

test("an unknown context list clears no page state (the safe reading of an empty list)", async () => {
  const page = seed("w-unknown");
  rememberScroll("inbox/e.md", 40);
  expect(await forgetDepartedContexts([])).toEqual({ verdict: "unmeasured" });
  expect(page.drafts()).toEqual({ "chat:c1": { subject: "", words: "draft in w-unknown" } });
  expect(page.scroll("note:a.md", NOTE_STAMP)).toBe(240);
  expect(page.address()).toEqual(address("t_w-unknown"));
  expect(leftAt("inbox/e.md")).toBe(40);
});

test("what pages were drawn from goes with a workspace that went, and not with one that came", async () => {
  mockOpened = emptyStore();
  let cleared = 0;
  const stop = onForgetPages(() => void (cleared += 1));
  await forgetDepartedContexts(["w1", "w2"]);
  cleared = 0;
  await forgetDepartedContexts(["w1", "w2", "w3"]);
  expect(cleared).toBe(0);
  await forgetDepartedContexts(["w1", "w3"]);
  expect(cleared).toBe(1);
  await forgetLocalCopies();
  expect(cleared).toBeGreaterThan(1);
  stop();
});
