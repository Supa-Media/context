import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { idbKeyValue, idbSetWhile, openMirrorDatabase } from "../features/offline/mirrorStore.web";
import { currentEpoch } from "../features/offline/epoch";
import { NOTHING_NEEDED, putMirroredNotes } from "../features/offline/mirror";
import { searchMirror } from "../features/offline/mirrorSearch";
import { kvMirrorStore } from "../features/offline/mirrorStoreCore";

/**
 * The IndexedDB wrapper, against a fake small enough to trust.
 *
 * Everything with a rule in it — the key layout, the barrier, the ancestor, the
 * prune — runs in the other mirror suites over a `Map`. What is left here is the
 * part only a browser has: that the four calls map onto IndexedDB's request
 * and transaction events, that a write resolves only when its transaction has
 * committed, and that every way a browser refuses storage answers `null`
 * rather than a store that fails later.
 */

type Handler = (() => void) | null;

class FakeRequest<T> {
  result!: T;
  error: Error | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
  onblocked: Handler = null;
  succeed(value: T): void {
    this.result = value;
    setTimeout(() => this.onsuccess?.(), 0);
  }
}

function fakeFactory(options: { refuse?: boolean; hang?: boolean; failDelete?: () => boolean } = {}) {
  const data = new Map<string, unknown>();
  let created = false;
  const db = {
    objectStoreNames: { contains: () => created },
    createObjectStore: () => {
      created = true;
    },
    onversionchange: null as Handler,
    close: () => {},
    transaction: () => {
      const tx = { oncomplete: null as Handler, onerror: null as Handler, onabort: null as Handler, error: null as Error | null };
      const respond = <T>(value: T) => {
        const request = new FakeRequest<T>();
        request.succeed(value);
        setTimeout(() => tx.oncomplete?.(), 1);
        return request;
      };
      return Object.assign(tx, {
        objectStore: () => ({
          get: (key: string) => respond(data.get(key)),
          put: (value: unknown, key: string) => respond(data.set(key, value) && undefined),
          delete: (key: string) => {
            if (options.failDelete?.()) {
              const request = new FakeRequest<undefined>();
              setTimeout(() => {
                request.error = new Error("delete failed");
                request.onerror?.();
                tx.error = request.error;
                tx.onerror?.();
              }, 0);
              return request;
            }
            return respond(data.delete(key) && undefined);
          },
          getAllKeys: () => respond([...data.keys()]),
        }),
      });
    },
  };
  const factory = {
    open: () => {
      const request = new FakeRequest<typeof db>();
      if (options.hang) return request;
      setTimeout(() => {
        if (options.refuse) {
          request.error = new Error("InvalidStateError");
          request.onerror?.();
          return;
        }
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  return { factory: factory as unknown as IDBFactory, data };
}

describe("the IndexedDB wrapper", () => {
  test("opens, probes, and round-trips the four operations", async () => {
    const { factory, data } = fakeFactory();
    const db = await openMirrorDatabase(factory);
    expect(db).not.toBeNull();
    // The probe cleaned up after itself.
    expect(data.size).toBe(0);
    const kv = idbKeyValue(db!);
    await kv.set("a", "1");
    await kv.set("b", "2");
    expect(await kv.get("a")).toBe("1");
    expect((await kv.keys()).sort()).toEqual(["a", "b"]);
    await kv.remove("a");
    expect(await kv.get("a")).toBeNull();
    expect(await kv.keys()).toEqual(["b"]);
  });

  test("a failed delete reaches the caller instead of being swallowed", async () => {
    let fail = false;
    const { factory, data } = fakeFactory({ failDelete: () => fail });
    const db = await openMirrorDatabase(factory);
    const kv = idbKeyValue(db!);
    await kv.set("a", "1");
    fail = true;
    await expect(kv.remove("a")).rejects.toThrow("delete failed");
    expect(data.get("a")).toBe("1");
  });

  test("a checked write lands only while the guard holds what was expected", async () => {
    const { factory } = fakeFactory();
    const db = (await openMirrorDatabase(factory))!;
    const kv = idbKeyValue(db);
    const setWhile = idbSetWhile(db);
    expect(await setWhile("page", "1", "mark", null)).toBe(true);
    await kv.set("mark", "a");
    expect(await setWhile("page", "2", "mark", null)).toBe(false);
    expect(await setWhile("page", "3", "mark", "b")).toBe(false);
    expect(await kv.get("page")).toBe("1");
    expect(await setWhile("page", "4", "mark", "a")).toBe(true);
    expect(await kv.get("page")).toBe("4");
  });

  test("no IndexedDB at all is no mirror, not a crash", async () => {
    expect(await openMirrorDatabase(undefined)).toBeNull();
  });

  test("a browser that refuses to open the database is no mirror", async () => {
    expect(await openMirrorDatabase(fakeFactory({ refuse: true }).factory)).toBeNull();
  });

  test("an open that never answers is no mirror, after the deadline", async () => {
    expect(await openMirrorDatabase(fakeFactory({ hang: true }).factory, 20)).toBeNull();
  });

  test("a factory whose open throws is no mirror", async () => {
    const throwing = {
      open: () => {
        throw new Error("SecurityError");
      },
    } as unknown as IDBFactory;
    expect(await openMirrorDatabase(throwing)).toBeNull();
  });
});

/*
  The web's offline search is the same code over this wrapper: the mirror's
  port is one interface, so a search that works over the `Map` in the other
  suites works here — this pins that it does, end to end, over IndexedDB's
  events rather than a `Map`'s synchronous answers.
*/
describe("searching the copy in IndexedDB", () => {
  test("a note written through the wrapper is found by the device search", async () => {
    const { factory } = fakeFactory();
    const db = await openMirrorDatabase(factory);
    const store = kvMirrorStore(idbKeyValue(db!), "indexeddb");
    await putMirroredNotes(
      store,
      currentEpoch(),
      "team",
      "ws_web",
      [
        {
          path: "1-projects/garden.md",
          text: "# Garden\n\nPlant the tomatoes in May.",
          etag: "e1",
          visibility: "team",
          inherited: "team",
          exception: false,
          readOnly: false,
        },
      ],
      NOTHING_NEEDED,
      Date.now(),
    );
    const answer = await searchMirror(store, "team", "ws_web", "tomatoes");
    expect(answer.hits).toEqual([
      { path: "1-projects/garden.md", title: "Garden", snippets: ["Plant the tomatoes in May."] },
    ]);
  });
});

/**
 * A browser tab keeps no copy of a workspace; only the desktop app does
 * (decided by the owner, 2026-10-08). The database an earlier version filled
 * is deleted, and nothing is opened in its place.
 */
describe("only the desktop app keeps a copy in the browser engine", () => {
  const scope = globalThis as { desktop?: unknown; indexedDB?: unknown };

  function freshModule(): typeof import("../features/offline/mirrorStore.web") {
    let loaded!: typeof import("../features/offline/mirrorStore.web");
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = require("../features/offline/mirrorStore.web");
    });
    return loaded;
  }

  afterEach(() => {
    delete scope.desktop;
    delete scope.indexedDB;
  });

  test("a plain browser tab: no mirror, and the old database is deleted", async () => {
    const { factory } = fakeFactory();
    const deleted: string[] = [];
    let opened = 0;
    scope.indexedDB = {
      ...factory,
      open: (...args: Parameters<IDBFactory["open"]>) => {
        opened += 1;
        return factory.open(...args);
      },
      deleteDatabase: (name: string) => {
        deleted.push(name);
        return {} as IDBOpenDBRequest;
      },
    };
    const web = freshModule();
    expect(web.mirrorSupported()).toBe(false);
    expect(await web.openMirrorStore()).toBeNull();
    expect(deleted).toEqual(["context-offline-mirror"]);
    expect(opened).toBe(0);
  });

  test("the desktop app: the mirror opens as before", async () => {
    scope.desktop = fakeDesktopBridge().bridge;
    scope.indexedDB = fakeFactory().factory;
    const web = freshModule();
    expect(web.mirrorSupported()).toBe(true);
    expect(await web.openMirrorStore()).not.toBeNull();
  });
});
