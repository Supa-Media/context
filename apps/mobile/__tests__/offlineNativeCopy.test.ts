/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { OfflineStoreBridge, UnsentRow } from "@context/desktop-bridge";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { keyFor, scopedKeyFor } from "../features/offline/keys";
import { isKept, MARKER } from "../features/offline/keptKeys";
import { nativeCopy } from "../features/offline/nativeCopy";
import { nativeCopyLater } from "../features/offline/nativeCopyLater";
import { meetingKey } from "../features/meetings/keys";

jest.mock("../features/offline/nativeCopyCode", () => ({
  loadNativeCopy: async () => jest.requireActual("../features/offline/nativeCopy"),
}));

/**
 * The second copy of unsent typing, against the ways an app ends: WebKit's
 * storage a few writes behind, emptied, or full, and the app closed before it
 * heard the last write.
 */

const A = keyFor("draft", "ws1", "a.md");
const B = keyFor("outbox", "ws1");

/** The shell's half: what is on its disk. */
class App {
  held = new Map<string, UnsentRow>();
  broken = false;
  calls = 0;
  private check() {
    this.calls += 1;
    if (this.broken) throw new Error("disk");
  }
  async unsentRows() {
    this.check();
    return [...this.held.values()].map((row) => ({ ...row }));
  }
  async setUnsent(key: string, value: string | null, at: number) {
    this.check();
    this.held.set(key, { key, value, at });
  }
  async forgetUnsent(key: string) {
    this.check();
    this.held.delete(key);
  }
  value(key: string) {
    return this.held.get(key)?.value;
  }
}

/** `localStorage`, with a size and a memory of what it held before. */
class Local {
  held: Map<string, string>;
  room = Infinity;
  constructor(from: Iterable<[string, string]> = []) {
    this.held = new Map(from);
  }
  get length() {
    return this.held.size;
  }
  key(index: number) {
    return [...this.held.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.held.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (!this.held.has(key) && this.held.size >= this.room) throw new Error("QuotaExceededError");
    this.held.set(key, value);
  }
  removeItem(key: string) {
    this.held.delete(key);
  }
}

function page(local: Local, app: App, now?: () => number) {
  const copy = nativeCopy(local, app, undefined, now);
  return {
    copy,
    set(key: string, value: string) {
      local.setItem(key, value);
      copy.changed(key);
    },
    remove(key: string) {
      local.removeItem(key);
      copy.changed(key);
    },
  };
}

const settled = async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
};

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("which keys have a second copy", () => {
  test("everything that can be the only copy of somebody's words, and nothing a server has", () => {
    for (const kind of ["draft", "outbox", "mail"] as const) expect(isKept(keyFor(kind, "ws1", "a.md"))).toBe(true);
    expect(isKept(scopedKeyFor("collaboration", "private", "ws1", "a.md"))).toBe(true);
    expect(isKept(meetingKey("ws1", "m1"))).toBe(true);
    expect(isKept("context.feedback.queue.v1")).toBe(true);
    for (const kind of ["note", "listing"] as const) expect(isKept(scopedKeyFor(kind, "team", "ws1", "a.md"))).toBe(false);
    expect(isKept(MARKER)).toBe(false);
    expect(isKept("theme")).toBe(false);
  });
});

describe("a launch after things went wrong", () => {
  test("storage that was emptied is filled again", async () => {
    const app = new App();
    const before = page(new Local(), app);
    before.set(A, "words");
    before.set(B, "queue");
    await settled();
    const local = new Local();
    await page(local, app).copy.ready();
    expect([local.getItem(A), local.getItem(B)]).toEqual(["words", "queue"]);
  });

  test("the app is told what it missed", async () => {
    const local = new Local([[A, "typed before this existed"], ["theme", "dark"]]);
    const app = new App();
    page(local, app);
    await settled();
    expect([...app.held.keys()]).toEqual([A]);
    // It was closed before it heard these two.
    local.setItem(A, "newer");
    local.setItem(B, "queue");
    local.setItem(MARKER, JSON.stringify({ at: Date.now() + 10 }));
    const { copy } = page(local, app);
    await copy.ready();
    await settled();
    expect([app.value(A), app.value(B), local.getItem(A)]).toEqual(["newer", "queue", "newer"]);
  });

  test("an edit that was sent does not come back", async () => {
    const app = new App();
    const local = new Local();
    const first = page(local, app);
    first.set(B, "queue");
    await settled();
    const behind = new Local(local.held);
    first.remove(B);
    await settled();
    await page(behind, app).copy.ready();
    expect(behind.getItem(B)).toBeNull();
    expect(app.held.has(B)).toBe(false);
  });

  /*
    The whole rule, against many endings. Each side stops hearing at a point of
    its own. Whichever heard last, for each key, is what a person last did.
  */
  test("whichever copy heard last is the one kept, for every key and every ending", async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const keys = [A, B, keyFor("mail", "ws1"), keyFor("draft", "ws2", "b.md")];
    for (let round = 0; round < 300; round += 1) {
      let clock = 1_000;
      // Sometimes the clock stands still or runs backwards.
      const now = () => (clock += random(5) - 1);
      const app = new App();
      const local = new Local();
      const running = page(local, app, now);
      await settled();
      const steps = 1 + random(12);
      const locals = [{ held: new Map(local.held), done: new Map<string, number>() }];
      const apps = [{ held: new Map(app.held), done: new Map<string, number>() }];
      const history = new Map<string, (string | null)[]>(keys.map((key) => [key, [null]]));
      for (let step = 0; step < steps; step += 1) {
        const key = keys[random(keys.length)]!;
        const value = random(4) === 0 ? null : `v${round}.${step}`;
        if (value === null) running.remove(key);
        else running.set(key, value);
        history.get(key)!.push(value);
        const done = new Map(locals.at(-1)!.done).set(key, history.get(key)!.length - 1);
        locals.push({ held: new Map(local.held), done });
        await settled();
        apps.push({ held: new Map(app.held), done });
      }
      const localAt = locals[random(locals.length)]!;
      const appAt = apps[random(apps.length)]!;
      const nextLocal = new Local(localAt.held);
      const nextApp = new App();
      nextApp.held = new Map(appAt.held);
      await page(nextLocal, nextApp, now).copy.ready();
      await settled();
      for (const key of keys) {
        const at = Math.max(localAt.done.get(key) ?? 0, appAt.done.get(key) ?? 0);
        const want = history.get(key)![at]!;
        expect({ round, key, here: nextLocal.getItem(key), app: nextApp.value(key) ?? null }).toEqual({ round, key, here: want, app: want });
      }
    }
  });
});

describe("while it runs", () => {
  test("typing is never held up, and ten keystrokes in a row are one write", async () => {
    const app = new App();
    const running = page(new Local(), app);
    await settled();
    app.calls = 0;
    for (let n = 0; n < 10; n += 1) running.set(A, `word ${n}`);
    await settled();
    expect(app.value(A)).toBe("word 9");
    expect(app.calls).toBe(1);
  });

  test("something typed before the app has answered is not replaced by what the app had", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "yesterday", at: 5 });
    const local = new Local();
    const running = page(local, app);
    running.set(A, "just now");
    await running.copy.ready();
    await settled();
    expect([local.getItem(A), app.value(A)]).toEqual(["just now", "just now"]);
  });

  test("an app that never answers holds a read up for three seconds and no longer", async () => {
    const app = new App();
    app.unsentRows = () => new Promise(() => {});
    let ready = false;
    void nativeCopy(new Local(), app).ready().then(() => (ready = true));
    await settled();
    expect(ready).toBe(false);
    jest.advanceTimersByTime(3_000);
    await settled();
    expect(ready).toBe(true);
  });

  test("a removal is remembered for a while and then its key is forgotten too", async () => {
    const app = new App();
    const running = page(new Local(), app);
    running.set(A, "words");
    running.remove(A);
    await settled();
    expect(app.value(A)).toBeNull();
    jest.advanceTimersByTime(5_000);
    await settled();
    expect(app.held.size).toBe(0);
  });

  test("an app that stops part-way does not bring back what was removed after", async () => {
    const app = new App();
    const local = new Local();
    const running = page(local, app);
    running.set(A, "sent since");
    await settled();
    app.broken = true;
    running.set(B, "queue");
    await settled();
    running.remove(A);
    await settled();
    app.broken = false;
    await page(local, app).copy.ready();
    await settled();
    expect([local.getItem(A), local.getItem(B)]).toEqual([null, "queue"]);
    expect([...app.held.keys()]).toEqual([B]);
  });

  test("words that do not fit are still answered, and are offered again next time", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "newer", at: 50 });
    const local = new Local([[A, "older"], [MARKER, JSON.stringify({ at: 10 })], ["x", "1"]]);
    const set = local.setItem.bind(local);
    local.setItem = (key, value) => {
      if (key === A) throw new Error("QuotaExceededError");
      set(key, value);
    };
    const { copy } = page(local, app);
    await copy.ready();
    expect(copy.heldBack.get(A)).toBe("newer");
    const next = new Local(local.held);
    await page(next, app).copy.ready();
    expect(next.getItem(A)).toBe("newer");
  });
});

describe("before its code has arrived", () => {
  const code = async () => ({ nativeCopy });
  const old = (at: number) => JSON.stringify({ at, settled: true });

  test("what is typed first beats what the app had, and other lost words still come back", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "app", at: 20 });
    app.held.set(B, { key: B, value: "lost", at: 20 });
    const stale = keyFor("draft", "ws1", "stale.md");
    app.held.set(stale, { key: stale, value: "newer", at: 20 });
    const local = new Local([[MARKER, old(10)], [stale, "older"]]);
    let arrive = () => {};
    const copy = nativeCopyLater(local, app, () => new Promise((resolve) => (arrive = () => resolve({ nativeCopy }))));
    local.setItem(A, "typed");
    copy.changed(A);
    arrive();
    await copy.ready();
    await copy.leftovers();
    expect([local.getItem(A), app.value(A), local.getItem(B), local.getItem(stale)]).toEqual(["typed", "typed", "lost", "newer"]);
  });

  test("the app closed before it arrived does not lose what was typed", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "app", at: 20 });
    const local = new Local([[MARKER, old(10)]]);
    const first = nativeCopyLater(local, app, () => new Promise(() => {}));
    local.setItem(A, "typed");
    first.changed(A);
    const next = nativeCopyLater(local, app, code);
    await next.ready();
    await next.leftovers();
    expect([local.getItem(A), app.value(A)]).toEqual(["typed", "typed"]);
  });

  test("code that never arrives leaves one copy, and a sign-out still hears what the app holds", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "app", at: 20 });
    const copy = nativeCopyLater(new Local(), app, () => Promise.reject(new Error("offline")));
    await copy.ready();
    expect(await copy.leftovers()).toEqual([A]);
  });
});

describe("the store the page opens", () => {
  function store(offlineStore?: Partial<OfflineStoreBridge>) {
    jest.resetModules();
    const bridge = offlineStore === undefined ? null : Object.freeze({ ...fakeDesktopBridge().bridge, offlineStore });
    (window as { desktop?: unknown }).desktop = bridge ?? undefined;
    return (require("../features/offline/store.web") as typeof import("../features/offline/store.web")).openStore();
  }
  function shell(app: App) {
    const none = async () => null as never;
    const rest = { readIndex: none, writeIndex: none, readBody: none, writeBody: none, readNote: none, removeBody: none, roots: none, forgetWorkspace: none, clearAll: none };
    return {
      ...rest,
      unsentRows: () => app.unsentRows(),
      setUnsent: (key: string, value: string | null, at: number) => app.setUnsent(key, value, at),
      forgetUnsent: (key: string) => app.forgetUnsent(key),
    };
  }
  beforeEach(() => {
    jest.useRealTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    delete (window as { desktop?: unknown }).desktop;
  });

  test("puts lost words back before the first read is answered", async () => {
    const app = new App();
    app.held.set(A, { key: A, value: "words", at: 5 });
    const kv = store(shell(app));
    expect(await kv.get(A)).toBe("words");
    await kv.set(B, "queue");
    expect((await kv.keys()).sort()).toEqual([MARKER, A, B].sort());
    expect(app.value(B)).toBe("queue");
  });

  test("a sign-out clears the app's copy, and is told when it did not", async () => {
    const app = new App();
    const kv = store(shell(app));
    await kv.set(A, "words");
    await kv.remove(A);
    expect(await kv.keys()).toEqual([MARKER]);
    expect(app.held.size).toBe(0);
    await kv.set(A, "words");
    await kv.keys();
    app.forgetUnsent = async () => {
      throw new Error("disk");
    };
    await kv.remove(A);
    expect(await kv.keys()).toContain(A);
  });

  test("a browser, and a shell with no store or half of one, work as they did", async () => {
    const app = new App();
    const { clearAll: _, ...half } = shell(app);
    for (const offered of [undefined, {}, half]) {
      const kv = store(offered);
      await kv.set(A, "words");
      expect([await kv.get(A), await kv.keys()]).toEqual(["words", [A]]);
    }
    expect(app.calls).toBe(0);
  });
});

describe("the notes copy", () => {
  function open(desktop: unknown) {
    jest.resetModules();
    (window as { desktop?: unknown }).desktop = desktop;
    const mirror = require("../features/offline/mirrorStore.web") as typeof import("../features/offline/mirrorStore.web");
    return mirror.openMirrorStore();
  }
  const bodies = new Map([["private/ws1/current/a.md", "text"]]);
  let cleared = 0;
  const app = {
    unsentRows: async () => [],
    setUnsent: async () => {},
    forgetUnsent: async () => {},
    readIndex: async () => "index",
    writeIndex: async () => {},
    readBody: async (...at: string[]) => bodies.get(at.join("/")) ?? null,
    writeBody: async () => {},
    readNote: async () => null,
    removeBody: async () => {},
    roots: async () => [{ scope: "private", workspaceId: "ws1" }],
    forgetWorkspace: async () => void (cleared += 1),
    clearAll: async () => void (cleared += 1),
  };
  beforeEach(() => {
    jest.useRealTimers();
  });
  afterEach(() => {
    delete (window as { desktop?: unknown }).desktop;
  });

  test("is the app's when the app keeps one", async () => {
    const store = await open(Object.freeze({ ...fakeDesktopBridge().bridge, offlineStore: app }));
    expect(store?.kind).toBe("files");
    expect(await store?.readBody("private", "ws1", "current", "a.md")).toBe("text");
    expect(await store?.roots()).toEqual([{ scope: "private", workspaceId: "ws1" }]);
  });

  test("is never deleted because the shell could not be recognised", async () => {
    // Not frozen, too new, or missing altogether: each reads as a browser, whose own leftover copy is deleted.
    for (const desktop of [undefined, { ...fakeDesktopBridge().bridge, offlineStore: app }, Object.freeze({ ...fakeDesktopBridge().bridge, version: 99, offlineStore: app })]) {
      expect(await open(desktop)).toBeNull();
    }
    expect(cleared).toBe(0);
  });
});
