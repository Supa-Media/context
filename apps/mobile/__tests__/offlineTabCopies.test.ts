/** @jest-environment jsdom */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { emptyOutbox, enqueue } from "../features/offline/outbox";
import { DurableCollaborationController } from "../features/console/collaboration/durable";
import { noteAnswered } from "../features/console/collaboration/replacedNote";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { setCurrentAccount } from "../features/offline/account";
import { filedKey } from "../features/offline/filed";
import { keyFor, scopedKeyFor } from "../features/offline/keys";

type Tab = typeof import("../features/offline/store.web");
/** A tab of its own: the module holds what one tab holds. */
function openTab(): Tab {
  let tab!: Tab;
  jest.isolateModules(() => {
    (require("../features/offline/account") as typeof import("../features/offline/account")).setCurrentAccount("alice");
    tab = require("../features/offline/store.web") as Tab;
  });
  return tab;
}
beforeEach(() => {
  localStorage.clear();
  setCurrentAccount("alice");
});

const key = (path = "a.md") => scopedKeyFor("collaboration", "private", "ws-1", path);
const noteKey = scopedKeyFor("note", "private", "ws-1", "a.md");
const disk = (each = key()) => localStorage.getItem(filedKey("alice", each));
const sent = (words = "sent") => JSON.stringify({ snapshot: words, pending: [] });
const unsent = (words = "unsent") => JSON.stringify({ snapshot: words, pending: [{ id: "1", update: words }] });
const queue = JSON.stringify(enqueue(emptyOutbox("ws-1"), { path: "a.md", text: "queued", baseEtag: "e1", now: 1 }));

test("a saved note is not written down, and opening it again in the same tab still finds it", async () => {
  const store = openTab().openStore();
  await store.set(key(), sent());
  await store.set(noteKey, "the note");
  expect(localStorage).toHaveLength(0);
  expect(await store.get(key())).toBe(sent());
  expect(await store.get(noteKey)).toBe("the note");
  expect((await store.keys()).sort()).toEqual([key(), noteKey].sort());
  // A clear goes by `keys`, and a removal is one.
  await store.remove(key());
  expect(await store.get(key())).toBeNull();
  // Another tab, or a reload, starts without it.
  expect(await openTab().openStore().get(noteKey)).toBeNull();
});

test("typing is on disk until it is sent, through a reload", async () => {
  await openTab().openStore().set(key(), unsent());
  const store = openTab().openStore();
  expect(await store.get(key())).toBe(unsent());
  // The note's controller takes them as its own when it opens (`durable.ts`), then sends them.
  await store.set(key(), unsent());
  await store.set(key(), sent());
  expect(disk()).toBeNull();
  expect(await store.get(key())).toBe(sent());
});

test("a note saved in one tab leaves the words another tab still has to send", async () => {
  const one = openTab().openStore();
  const two = openTab().openStore();
  await one.set(key(), unsent("one"));
  await two.set(key(), unsent("two"));
  await one.set(key(), sent());
  expect(disk()).toBe(unsent("two"));
  // Looked at, by a count of what waits: still the other tab's.
  expect(await one.get(key())).toBe(unsent("two"));
  await one.set(key(), sent());
  expect(disk()).toBe(unsent("two"));
});

test.each([
  ["draft", keyFor("draft", "ws-1", "a.md"), "{}"],
  ["queued edit", keyFor("outbox", "ws-1"), queue],
])("a %s has the note's record beside it on disk", async (_, typedKey, value) => {
  const store = openTab().openStore();
  await store.set(key(), sent());
  await store.set(key("other.md"), sent());
  await store.set(noteKey, "the note");
  await store.set(typedKey, value);
  expect(disk()).toBe(sent());
  expect(localStorage.getItem(noteKey)).toBe("the note");
  expect(disk(key("other.md"))).toBeNull();
  // A later save of it stays there too, until the typing is gone.
  await store.set(key(), sent("newer"));
  expect(disk()).toBe(sent("newer"));
  await store.remove(typedKey);
  await store.set(key(), sent("newest"));
  expect(disk()).toBeNull();
});

test("live-sync records an earlier version left are taken off the disk, and nothing else", async () => {
  const mine = (each: string) => filedKey("alice", each);
  localStorage.setItem(mine(key()), sent());
  localStorage.setItem(noteKey, "the note");
  localStorage.setItem(mine(key("typed.md")), unsent());
  localStorage.setItem(mine(key("drafted.md")), sent());
  localStorage.setItem(mine(keyFor("draft", "ws-1", "drafted.md")), "{}");
  localStorage.setItem(scopedKeyFor("listing", "private", "ws-1", ""), "names");
  localStorage.setItem("something.else", "x");
  const tab = openTab();
  tab.gatherCopies(false);
  expect(disk()).toBeNull();
  expect(localStorage).toHaveLength(6);
  // Still at hand in this tab.
  expect(await tab.openStore().get(key())).toBe(sent());
});

test("with app.browser-copy on, a note's text is written down as before", async () => {
  const tab = openTab();
  const store = tab.openStore();
  await store.set(noteKey, "opened before the switch was known");
  expect(localStorage.getItem(noteKey)).toBeNull();
  tab.gatherCopies(true);
  expect(localStorage.getItem(noteKey)).toBe("opened before the switch was known");
  await store.set(noteKey, "opened after");
  await store.set(key(), sent());
  expect(await openTab().openStore().get(noteKey)).toBe("opened after");
  expect(disk()).toBeNull();
  // Off again: the next save takes it back.
  tab.gatherCopies(false);
  await store.set(noteKey, "off");
  expect(localStorage.getItem(noteKey)).toBeNull();
  expect(await store.get(noteKey)).toBe("off");
});

test("a sign-out in another tab clears the copies held here", async () => {
  const store = openTab().openStore();
  await store.set(noteKey, "the note");
  window.dispatchEvent(new StorageEvent("storage", { key: "context.lc.last-account", newValue: null }));
  expect(await store.get(noteKey)).toBeNull();
});

test("a sign-out clears this tab's copies even while its disk can't be written", async () => {
  const tab = openTab();
  const store = tab.openStore();
  await store.set(noteKey, "the note");
  tab.clearTabCopies();
  expect(await store.get(noteKey)).toBeNull();
});

test("a copy removed in one tab goes from the others", async () => {
  const channels: { onmessage: ((event: { data: string }) => void) | null }[] = [];
  const scope = globalThis as { BroadcastChannel?: unknown };
  const real = scope.BroadcastChannel;
  scope.BroadcastChannel = class {
    onmessage = null;
    constructor() { channels.push(this); }
    postMessage(data: string) { for (const each of channels) if (each !== this) each.onmessage?.({ data }); }
  };
  try {
    const one = openTab().openStore();
    const two = openTab().openStore();
    await one.set(noteKey, "the note");
    await two.set(noteKey, "the note");
    await one.remove(noteKey);
    expect(await two.get(noteKey)).toBeNull();
  } finally {
    scope.BroadcastChannel = real;
  }
});

test("a draft written in one tab leaves the words another tab has on disk", async () => {
  const one = openTab().openStore();
  await one.set(key(), sent());
  await openTab().openStore().set(key(), unsent("two"));
  await one.set(keyFor("draft", "ws-1", "a.md"), "{}");
  expect(disk()).toBe(unsent("two"));
});

test("a record that can't be read doesn't stand before a good one", async () => {
  localStorage.setItem(filedKey("alice", key()), "{broken");
  const store = openTab().openStore();
  await store.set(key(), sent());
  expect(await store.get(key())).toBe(sent());
});

test("in a nearly full browser, a draft still has its note's record beside it, written before it", async () => {
  const store = openTab().openStore();
  await store.set(key(), sent("r".repeat(50_000)));
  await store.set(noteKey, "t".repeat(60_000));
  const real = Storage.prototype.setItem;
  const order: string[] = [];
  const spy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, each: string, value: string) {
    const used = Object.keys(localStorage).reduce((sum, one) => sum + (one === each ? 0 : localStorage.getItem(one)!.length), 0);
    if (used + value.length > 80_000) throw new DOMException("full", "QuotaExceededError");
    order.push(each);
    real.call(this, each, value);
  });
  try {
    await store.set(keyFor("draft", "ws-1", "a.md"), "{}");
  } finally {
    spy.mockRestore();
  }
  expect(disk()).toBe(sent("r".repeat(50_000)));
  expect(order).toEqual([filedKey("alice", key()), filedKey("alice", keyFor("draft", "ws-1", "a.md"))]);
});

test("a tab holds the 300 copies used last, and an older one on the disk doesn't replace its own", async () => {
  const tab = openTab();
  const store = tab.openStore();
  for (let n = 0; n < 300; n += 1) await store.set(key(`n${n}.md`), sent(`${n}`));
  expect(await store.get(key("n0.md"))).toBe(sent("0"));
  await store.set(key("one more.md"), sent());
  expect(await store.get(key("n0.md"))).toBe(sent("0"));
  expect(await store.get(key("n1.md"))).toBeNull();
  localStorage.setItem(filedKey("alice", key("n0.md")), sent("older"));
  tab.gatherCopies(false);
  expect(await store.get(key("n0.md"))).toBe(sent("0"));
  // And at most 20 million characters.
  await store.set(key("long.md"), sent("x".repeat(19_999_000)));
  expect((await store.keys()).length).toBeLessThan(100);
  expect(await store.get(key("long.md"))).not.toBeNull();
});

test("the console takes old records off the disk once its queue is read, and follows app.browser-copy", async () => {
  let ready = true;
  let on = false;
  const gathered: boolean[] = [];
  await jest.isolateModulesAsync(async () => {
    jest.doMock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => on }));
    jest.doMock("../features/offline/store", () => ({
      ...(jest.requireActual("../features/offline/store.web") as object),
      gatherCopies: (text: boolean) => void gathered.push(text),
    }));
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { act, createElement } = require("react") as typeof import("react");
    const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
    const { useOfflineNotes } = require("../features/offline/useOfflineNotes") as typeof import("../features/offline/useOfflineNotes");
    /* eslint-enable @typescript-eslint/no-require-imports */
    const Probe = () => {
      ready = useOfflineNotes({ workspaceId: "ws-1", tier: "private", write: (async () => ({ kind: "failed", message: "unused" })) as never }).ready;
      return null;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => { root.render(createElement(Probe)); await settle(50); });
    expect({ ready, gathered }).toEqual({ ready: true, gathered: [false] });
    on = true;
    await act(async () => { root.render(createElement(Probe, { key: "again" })); await settle(50); });
    expect(gathered.at(-1)).toBe(true);
    await act(async () => root.unmount());
  });
  jest.dontMock("../features/offline/browserCopy");
  jest.dontMock("../features/offline/store");
});

test("the desktop app writes its copies down as before", async () => {
  (window as unknown as { desktop?: unknown }).desktop = fakeDesktopBridge().bridge;
  try {
    const store = openTab().openStore();
    await store.set(key(), sent());
    expect(disk()).toBe(sent());
  } finally {
    delete (window as unknown as { desktop?: unknown }).desktop;
  }
});

const server = (text: string) => {
  const doc = createSharedDoc({});
  doc.doc.transact(() => doc.text.insert(0, text), "server");
  return doc;
};
/** An open note in `tab`, on a server that takes edits only when `takes`. */
function openNote(tab: Tab, doc: ReturnType<typeof server>, takes: boolean) {
  return new DurableCollaborationController({
    workspaceId: "ws-1", path: "a.md", scope: "private", initialText: "", store: tab.openStore(), onText: () => {}, onState: () => {}, online: () => true,
    base: () => ({ text: "hello", etag: "c2.doc-1.r1" }),
    transport: {
      mint: async () => "grant",
      request: async (_token, body) => {
        if (body.update !== undefined || body.replacement !== undefined) {
          if (!takes) return new Promise(() => {});
          if (body.update !== undefined) doc.applyRemote(body.update);
          else doc.doc.transact(() => { doc.text.delete(0, doc.text.length); doc.text.insert(0, body.replacement!.text); }, "server");
        }
        return { documentId: "doc-1", update: doc.snapshot(), text: doc.markdown(), etag: "c2.doc-1.r2" };
      },
    },
  });
}
const settle = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));

test.each([
  ["live edit", undefined],
  ["offline draft", { baseline: "hello", desired: "hello again", baseEtag: "c2.doc-1.r1", offline: true }],
  ["draft already on its way", { baseline: "hello", desired: "hello again", baseEtag: "c2.doc-1.r1", offline: true, sent: "hello again" }],
])("a %s an earlier visit left is sent when its note opens, and then leaves the disk", async (_, recovery) => {
  const doc = server("hello");
  if (recovery === undefined) {
    const first = openNote(openTab(), doc, false);
    await first.start();
    first.changeForHook("hello again");
    await settle();
    first.stop();
  } else {
    localStorage.setItem(filedKey("alice", key()), JSON.stringify({ version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery }));
  }
  expect(disk()).not.toBeNull();
  const again = openNote(openTab(), doc, true);
  await again.start();
  await settle();
  expect(doc.markdown()).toBe("hello again");
  expect(again.state.status).toBe("saved");
  expect(disk()).toBeNull();
  again.stop();
});

test("words of an earlier note at the path are set aside once, and don't come back", async () => {
  const earlier = { version: 1, documentId: "doc-0", etag: "c2.doc-0.r1", snapshot: "", pending: [], recovery: { baseline: "old", desired: "old words", baseEtag: "c2.doc-0.r1", offline: true } };
  localStorage.setItem(filedKey("alice", key()), JSON.stringify(earlier));
  await noteAnswered(openTab().openStore(), key(), { text: "another note entirely", etag: "c2.doc-1.r1" });
  expect(disk()).toBeNull();
  expect(JSON.stringify({ ...localStorage })).toContain("old words");
});
