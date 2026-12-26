import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";

/**
 * Waiting reports are filed by account (`feedback/reportFiles.ts`): two
 * accounts on one device, storage that fails, and a restart. A "start" is a
 * fresh copy of every module over the same device, so nothing held in memory
 * comes with it. The store is the real filed view, not a stand-in.
 */

type Answer = { kind: "sent"; eventId: string } | { kind: "limited"; retryAfterMs: number } | { kind: "failed" } | { kind: "rejected" };
const SENT: Answer = { kind: "sent", eventId: "7f2c9a1b00112233445566778899aabb" };

const mockShared: {
  device: KeyValueStore;
  sent: { clientReportId: string; writerId?: string }[];
  answer: (id: string) => Answer | Promise<Answer>;
} = { device: null as never, sent: [], answer: () => SENT };

jest.mock("../features/feedback/transport", () => ({
  sendFeedbackReport: async (report: { clientReportId: string; writerId?: string }) => {
    mockShared.sent.push(report);
    return mockShared.answer(report.clientReportId);
  },
}));
jest.mock("../features/offline/store", () => ({
  openStore: () => (jest.requireActual("../features/offline/filed") as typeof import("../features/offline/filed")).filedStore(mockShared.device),
}));
jest.mock("../features/offline/mailStore", () => ({ openMailStore: () => mockShared.device }));

const OLD = "context.feedback.queue.v1";
const OLD_MARK = "context.feedback.queue.v1.session";
const listOf = (account: string) => `context.feedback.reports.v2\u001f${account}`;

let held: Map<string, string>;
let refuse: { set?: (key: string) => boolean; remove?: (key: string) => boolean; get?: (key: string) => boolean };

function start(account: string | null) {
  let modules!: {
    queue: typeof import("../features/feedback/queue");
    files: typeof import("../features/feedback/reportFiles");
    account: typeof import("../features/offline/account");
    signOut: typeof import("../features/offline/signOut");
  };
  jest.isolateModules(() => {
    modules = {
      queue: require("../features/feedback/queue"),
      files: require("../features/feedback/reportFiles"),
      account: require("../features/offline/account"),
      signOut: require("../features/offline/signOut"),
    };
  });
  modules.account.setCurrentAccount(account);
  return { ...modules, as: (next: string | null) => modules.account.setCurrentAccount(next) };
}

const report = (id: string, writerId: string | undefined = "ana", over: object = {}) => ({
  clientReportId: id,
  writerId,
  message: "It jumped back",
  source: "menu" as const,
  screen: "/console/:context",
  ...over,
});
const sent = () => mockShared.sent.map((item) => `${item.writerId}:${item.clientReportId}`);
const ids = (key: string) => (JSON.parse(held.get(key) ?? "[]") as { clientReportId: string }[]).map((item) => item.clientReportId);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
function waiting() {
  let answer!: (value: Answer) => void;
  const promise = new Promise<Answer>((resolve) => (answer = resolve));
  return { promise, answer };
}

beforeEach(() => {
  held = new Map();
  refuse = {};
  const guard = (how: keyof typeof refuse, key: string) => {
    if (refuse[how]?.(key)) throw new Error("the store refused");
  };
  mockShared.device = {
    durable: true,
    get: async (key) => (guard("get", key), held.get(key) ?? null),
    set: async (key, value) => (guard("set", key), void held.set(key, value)),
    remove: async (key) => (guard("remove", key), void held.delete(key)),
    keys: async () => [...held.keys()],
  };
  mockShared.sent = [];
  mockShared.answer = () => SENT;
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("each account has its own list", () => {
  test("counting and sending read the signed-in account's list only", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    app.as("ben");
    expect(await app.queue.queuedCount()).toBe(0);
    await app.queue.drainQueue();
    expect(sent()).toEqual([]);
    app.as("ana");
    expect(await app.queue.queuedCount()).toBe(1);
    await app.queue.drainQueue();
    expect(sent()).toEqual(["ana:a"]);
  });

  test("signing out clears that account's list only", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    app.as("ben");
    await app.queue.enqueue(report("b", "ben"));
    expect((await app.signOut.forgetReports()).verdict).toBe("cleared");
    expect(held.has(listOf("ben"))).toBe(false);
    app.as("ana");
    expect(await app.queue.queuedCount()).toBe(1);
  });

  test("the clear after the session has ended still knows the account", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    app.as(null);
    expect((await app.signOut.forgetReports("ana")).verdict).toBe("cleared");
    expect(held.has(listOf("ana"))).toBe(false);
  });

  test("a report opened before a change of account stays with its writer", async () => {
    const app = start("ben");
    expect(await app.queue.submit(report("a"), { online: false })).toEqual({ kind: "offline" });
    expect(ids(listOf("ana"))).toEqual(["a"]);
    expect(held.has(listOf("ben"))).toBe(false);
  });

  test("a report with no writer is never stored", async () => {
    const app = start("ana");
    await expect(app.queue.enqueue(report("a", ""))).rejects.toThrow();
    await expect(app.queue.submit(report("b", ""), { online: false })).rejects.toThrow();
    expect([...held.keys()]).toEqual([]);
  });

  test.each([SENT, { kind: "limited", retryAfterMs: 1000 } as const, { kind: "rejected" } as const])(
    "an answer ($kind) that lands after a change of account touches the writer's list only",
    async (answer) => {
      const app = start("ana");
      await app.queue.enqueue(report("same"));
      await app.queue.enqueue(report("next"));
      const first = waiting();
      mockShared.answer = () => first.promise;
      const run = app.queue.drainQueue();
      await settle();
      app.as("ben");
      await app.queue.enqueue(report("same", "ben"));
      first.answer(answer);
      await run;
      expect(sent()).toEqual(["ana:same"]);
      expect(ids(listOf("ben"))).toEqual(["same"]);
      expect(ids(listOf("ana"))).toContain("next");
    },
  );

  test("a change of account while a write is being made does not move it", async () => {
    const app = start("ana");
    const set = mockShared.device.set;
    mockShared.device.set = async (key, value) => {
      app.as("ben");
      await set(key, value);
    };
    await app.queue.enqueue(report("a"));
    expect([...held.keys()]).toEqual([listOf("ana")]);
  });

  test("the next account's run does not wait for the last one's", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    mockShared.answer = () => new Promise<Answer>(() => {});
    void app.queue.drainQueue();
    await settle();
    app.as("ben");
    await app.queue.enqueue(report("b", "ben"));
    mockShared.answer = () => SENT;
    await app.queue.drainQueue();
    expect(sent()).toEqual(["ana:a", "ben:b"]);
  });
});

describe("storage that fails, and a restart", () => {
  test("waiting reports are still there, for their writer, after a restart", async () => {
    await start("ana").queue.enqueue(report("a"));
    await start("ben").queue.drainQueue();
    expect(sent()).toEqual([]);
    await start("ana").queue.drainQueue();
    expect(sent()).toEqual(["ana:a"]);
  });

  test("a list that cannot be read is neither replaced nor counted as empty", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    refuse.get = (key) => key === listOf("ana");
    await expect(app.queue.enqueue(report("b"))).rejects.toThrow("refused");
    await expect(app.queue.queuedCount()).rejects.toThrow("refused");
    await app.queue.drainQueue();
    expect(sent()).toEqual([]);
    refuse = {};
    expect(ids(listOf("ana"))).toEqual(["a"]);
  });

  test("a new report that will not fit leaves the ones waiting", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    refuse.set = (key) => key === listOf("ana");
    await expect(app.queue.submit(report("b"), { online: false })).rejects.toThrow("refused");
    refuse = {};
    expect(ids(listOf("ana"))).toEqual(["a"]);
  });

  test("the mark and the removal both refused, then a restart: the next account sends nothing", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    refuse = { set: () => true, remove: () => true };
    expect((await app.signOut.forgetReports()).verdict).toBe("left-behind");
    const next = start("ben");
    expect(await next.queue.queuedCount()).toBe(0);
    await next.queue.drainQueue();
    expect(sent()).toEqual([]);
  });

  test("a removal refused at sign-out stays deleted after a restart", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    refuse.remove = (key) => key === listOf("ana");
    expect((await app.signOut.forgetReports()).verdict).toBe("left-behind");
    const later = start("ana");
    expect(await later.queue.queuedCount()).toBe(0);
    await later.queue.drainQueue();
    expect(sent()).toEqual([]);
  });
});

describe("the old name", () => {
  const old = (list: object[], mark?: string) => {
    held.set(OLD, JSON.stringify(list));
    if (mark !== undefined) held.set(OLD_MARK, mark);
  };

  test("entries move to their writer's list, the rest are deleted", async () => {
    old([report("a"), report("b", "ben"), report("nobody", "")]);
    const app = start("ben");
    await app.files.settleOldReports();
    expect(held.has(OLD)).toBe(false);
    expect(ids(listOf("ana"))).toEqual(["a"]);
    expect(ids(listOf("ben"))).toEqual(["b"]);
    expect(sent()).toEqual([]);
  });

  test("an entry a sign-out had already deleted is not brought back", async () => {
    old([report("gone", "ana", { session: "before" }), report("kept", "ana", { session: "now" })], "now");
    await start("ana").files.settleOldReports();
    expect(ids(listOf("ana"))).toEqual(["kept"]);
  });

  test("one an older tab adds later is dealt with at the next start", async () => {
    await start("ana").files.settleOldReports();
    old([report("nobody", "")]);
    await start("ana").queue.drainQueue();
    expect(held.has(OLD)).toBe(false);
    expect(sent()).toEqual([]);
  });

  test("a move that cannot be written keeps the entry, counts it, and moves it next time", async () => {
    old([report("a"), report("nobody", "")]);
    refuse.set = (key) => key === listOf("ana");
    const app = start("ana");
    expect(await app.queue.queuedCount()).toBe(1);
    await app.queue.drainQueue();
    expect(sent()).toEqual([]);
    expect(ids(OLD)).toEqual(["a"]);
    refuse = {};
    await start("ana").queue.drainQueue();
    expect(sent()).toEqual(["ana:a"]);
    expect(held.has(OLD)).toBe(false);
  });

  test("an old entry that cannot be removed is not listed twice", async () => {
    old([report("a")]);
    refuse.remove = (key) => key === OLD;
    const app = start("ana");
    await expect(app.files.settleOldReports()).rejects.toThrow("refused");
    expect(await app.queue.queuedCount()).toBe(1);
    expect(ids(listOf("ana"))).toEqual(["a"]);
  });

  test("something that is not a list is left alone and does not stop new reports", async () => {
    held.set(OLD, "not json");
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    await app.queue.drainQueue();
    expect(sent()).toEqual(["ana:a"]);
    expect(held.get(OLD)).toBe("not json");
  });

  test("signing out deletes that account's old entries and keeps others that could not move", async () => {
    old([report("a"), report("b", "ben")], "now");
    refuse.set = (key) => key.startsWith("context.feedback.reports.v2");
    const app = start("ana");
    expect((await app.signOut.forgetReports()).verdict).toBe("cleared");
    expect(ids(OLD)).toEqual(["b"]);
    expect(held.get(OLD_MARK)).toBe("now");
  });

  test("once it is empty, signing out moves its mark so an older tab writes nothing back", async () => {
    old([report("a")], "now");
    await start("ana").signOut.forgetReports();
    expect(held.has(OLD)).toBe(false);
    expect(held.get(OLD_MARK)).not.toBe("now");
  });

  test("the old mark moves even where no older sign-out had set one", async () => {
    await start("ana").signOut.forgetReports();
    expect(held.get(OLD_MARK)).toBeDefined();
  });

  test("a move still under way when the account signs out brings nothing back", async () => {
    old([report("a")]);
    const app = start("ana");
    const moving = app.files.settleOldReports();
    const cleared = app.signOut.forgetReports();
    await Promise.allSettled([moving, cleared]);
    await start("ana").queue.drainQueue();
    expect(sent()).toEqual([]);
  });
});

describe("refusals and joined accounts", () => {
  test("a refusal while waiting leaves a count for the writer and none of the words", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    await app.queue.enqueue(report("b"));
    mockShared.answer = () => ({ kind: "rejected" });
    await app.queue.drainQueue();
    expect(await app.files.refusedCount("ana")).toBe(2);
    expect(await app.files.refusedCount("ben")).toBe(0);
    await app.signOut.forgetReports();
    expect(await app.files.refusedCount("ana")).toBe(2);
    await app.files.forgetRefused("ana");
    expect([...held.values()].join()).not.toContain("jumped");
    expect(await app.files.refusedCount("ana")).toBe(0);
  });

  test("when one account is closed into another, its waiting reports follow", async () => {
    const app = start("ana");
    await app.queue.enqueue(report("a"));
    app.account.accountJoined("ana", "amy");
    await app.files.moveReports("ana", "amy");
    expect(held.has(listOf("ana"))).toBe(false);
    await start("amy").queue.drainQueue();
    expect(sent()).toEqual(["amy:a"]);
  });
});

describe("the Mac app's second copy", () => {
  test("covers the new names and drops the old ones", () => {
    const { isKept } = require("../features/offline/nativeCopy") as typeof import("../features/offline/nativeCopy");
    for (const key of [OLD, OLD_MARK, listOf("ana"), "context.feedback.reports.mark.v2\u001fana", "context.feedback.reports.refused.v2\u001fana"]) {
      expect(isKept(key)).toBe(true);
    }
  });

  test("an old entry put back from the copy is removed from both", async () => {
    const { nativeCopy, MARKER } = require("../features/offline/nativeCopy") as typeof import("../features/offline/nativeCopy");
    const rows = new Map([[OLD, { key: OLD, value: JSON.stringify([report("nobody", "")]), at: 10 }]]);
    const local = new Map<string, string>();
    const storage = {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => void local.set(key, value),
      removeItem: (key: string) => void local.delete(key),
      key: (index: number) => [...local.keys()][index] ?? null,
      get length() {
        return local.size;
      },
    };
    const copy = nativeCopy(storage, {
      unsentRows: async () => [...rows.values()],
      setUnsent: async (key: string, value: string | null, at: number) => void rows.set(key, { key, value: value as string, at }),
      forgetUnsent: async (key: string) => void rows.delete(key),
    });
    mockShared.device = {
      durable: true,
      get: async (key) => (await copy.ready(), local.get(key) ?? null),
      set: async (key, value) => (void local.set(key, value), copy.changed(key)),
      remove: async (key) => (void local.delete(key), copy.changed(key)),
      keys: async () => [...local.keys()].filter((key) => key !== MARKER),
    };
    await start("ana").files.settleOldReports();
    await copy.leftovers();
    expect(local.has(OLD)).toBe(false);
    expect(rows.get(OLD)?.value ?? null).toBeNull();
  });
});
