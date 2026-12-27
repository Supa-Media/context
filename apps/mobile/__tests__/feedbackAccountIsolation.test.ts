/**
 * Waiting feedback reports, two accounts on one device (SUPA-424).
 *
 * Made-up accounts `acct-a` and `acct-b` against the real `filedStore`, an
 * in-memory device store and the real queue. The transport is stubbed, but its
 * stub applies the same writer rule as `transport.ts`: a report goes only while
 * its writer is the signed-in account. The device store lives on `globalThis`,
 * so a simulated restart (`jest.resetModules`) keeps what was written.
 *
 * Expected to fail on the branch before account filing: account B saw A's count,
 * and B's sign-out deleted A's report.
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";

const mockDeviceKey = "__accountIsolationDevice";

jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const { filedStore } = jest.requireActual<typeof import("../features/offline/filed")>("../features/offline/filed");
  const g = globalThis as unknown as Record<string, KeyValueStore | undefined>;
  g[mockDeviceKey] ??= memoryStore();
  const device = g[mockDeviceKey]!;
  return {
    openStore: () => filedStore(device),
    openStoreAs: (account: string | null) => {
      if (account === null) throw new Error("no account");
      return filedStore(device, account);
    },
    openDeviceStore: () => device,
  };
});

type MockResult =
  | { kind: "mockSent"; eventId: string }
  | { kind: "limited"; retryAfterMs: number }
  | { kind: "failed" }
  | { kind: "rejected" };

const mockSent: { clientReportId: string; as: string | null }[] = [];
let mockAnswer: (id: string) => Promise<MockResult> = async () => SENT;
const SENT: MockResult = { kind: "mockSent", eventId: "7f2c9a1b00112233445566778899aabb" };

jest.mock("../features/feedback/transport", () => ({
  sendFeedbackReport: async (report: { clientReportId: string; writerId?: string }) => {
    const account = jest.requireActual<typeof import("../features/offline/account")>("../features/offline/account");
    const signedIn = account.homeOf(account.currentAccount());
    if (signedIn === null || report.writerId === undefined || account.homeOf(report.writerId) !== signedIn) {
      return { kind: "failed" };
    }
    const result = await mockAnswer(report.clientReportId);
    if (result.kind === "mockSent") mockSent.push({ clientReportId: report.clientReportId, as: signedIn });
    return result;
  },
}));

const device = (): KeyValueStore => (globalThis as unknown as Record<string, KeyValueStore>)[mockDeviceKey]!;

let account: typeof import("../features/offline/account");
let queue: typeof import("../features/feedback/queue");
let filed: typeof import("../features/offline/filed");

function load() {
  account = require("../features/offline/account");
  queue = require("../features/feedback/queue");
  filed = require("../features/offline/filed");
}

/** A report written by whoever is signed in when `as` is named. */
function draft(id: string, as: string | undefined, over: Record<string, unknown> = {}) {
  return {
    clientReportId: id,
    message: "It jumped back",
    source: "menu" as const,
    screen: "/console/:context",
    writerId: as,
    ...over,
  };
}

const OFFLINE = { online: false };
const NOON = new Date(2026, 8, 29, 12, 0, 0).getTime();

beforeEach(async () => {
  jest.resetModules();
  load();
  mockSent.length = 0;
  mockAnswer = async () => SENT;
  for (const key of await device().keys()) await device().remove(key);
  account.setCurrentAccount("acct-a");
});

describe("counts and clears stay with their account", () => {
  test("account B does not count account A's waiting report", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    expect(await queue.queuedCount()).toBe(1);
    account.setCurrentAccount("acct-b");
    expect(await queue.queuedCount()).toBe(0);
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(1);
  });

  test("account B's sign-out leaves account A's report in place", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    account.setCurrentAccount("acct-b");
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(1);
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([{ clientReportId: "a1", as: "acct-a" }]);
  });

  test("account A's sign-out deletes A's reports, and nothing of B's", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    account.setCurrentAccount("acct-b");
    await queue.submit(draft("b1", "acct-b"), OFFLINE);
    account.setCurrentAccount("acct-a");
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(await queue.queuedCount()).toBe(0);
    account.setCurrentAccount("acct-b");
    expect(await queue.queuedCount()).toBe(1);
  });
});

describe("deleting a waiting report reaches its writer's queue", () => {
  test("Delete after an account switch removes the writer's report, not nothing", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    account.setCurrentAccount("acct-b");
    await queue.discard("a1", "acct-a");
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(0);
  });

  test("Delete never touches another account's report with the same id", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    account.setCurrentAccount("acct-b");
    await queue.submit(draft("b1", "acct-b"), OFFLINE);
    await queue.discard("b1", "acct-a");
    expect(await queue.queuedCount()).toBe(1);
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(1);
  });
});

describe("a background refusal is shown only to its writer", () => {
  test("a waiting report the server refuses is deleted, and its writer is told once", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    await queue.drainQueue(NOON);
    expect(await queue.queuedCount()).toBe(0);
    expect(await queue.refusedNotice()).toBe(1);
    account.setCurrentAccount("acct-b");
    expect(await queue.refusedNotice()).toBe(0);
    account.setCurrentAccount("acct-a");
    await queue.clearRefusedNotice();
    expect(await queue.refusedNotice()).toBe(0);
  });

  test("a refusal the writer has not seen counts up, and never shows another person's", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    await queue.submit(draft("a2", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    await queue.drainQueue(NOON);
    expect(await queue.refusedNotice()).toBe(2);
  });

  test("a refusal in the foreground is not counted as a background one", async () => {
    mockAnswer = async () => ({ kind: "rejected" });
    await queue.submit(draft("a3", "acct-a"), { online: true, now: NOON });
    expect(await queue.refusedNotice()).toBe(0);
  });
});

describe("a refused report is never lost before its writer is told", () => {
  /** A fresh process: nothing held in memory. */
  function restart() {
    jest.resetModules();
    load();
  }

  /** Fails every write that would record the refusal, as a broken or full store would. */
  function failMarking() {
    const write = device().set.bind(device());
    return jest.spyOn(device(), "set").mockImplementation((async (key: string, value: string) => {
      if (value.includes('"refused":true')) throw new Error("storage full");
      return write(key, value);
    }) as never);
  }
  const stored = async () =>
    (await Promise.all((await device().keys()).map((key) => device().get(key)))).join("\n");

  test("the refusal is recorded without the words, and survives a restart", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    await queue.drainQueue(NOON);
    expect(await stored()).not.toContain(draft("a1", "acct-a").message);
    restart();
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(0);
    expect(await queue.refusedNotice()).toBe(1);
  });

  test("when it cannot be recorded, a restart still ends with the writer told", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    const set = failMarking();
    await queue.drainQueue(NOON);
    set.mockRestore();
    restart();
    account.setCurrentAccount("acct-a");
    // The report is still here, not silently gone.
    expect(await queue.queuedCount()).toBe(1);
    mockAnswer = async () => ({ kind: "rejected" });
    await queue.drainQueue(NOON);
    expect(await queue.refusedNotice()).toBe(1);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("while the app stays open it is not sent again, and the reports behind it still go", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    await queue.submit(draft("a2", "acct-a"), OFFLINE);
    const tried: string[] = [];
    mockAnswer = async (id) => {
      tried.push(id);
      return id === "a1" ? { kind: "rejected" } : SENT;
    };
    const set = failMarking();
    await queue.drainQueue(NOON);
    await queue.drainQueue(NOON);
    set.mockRestore();
    expect(tried).toEqual(["a1", "a2"]);
    expect(await queue.queuedCount()).toBe(0);
    expect(await queue.refusedNotice()).toBe(1);
  });

  test("its writer is still told, and nobody else is", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    const set = failMarking();
    const seen: Promise<number>[] = [];
    const stop = queue.onQueueChange(() => seen.push(queue.refusedNotice()));
    await queue.drainQueue(NOON);
    stop();
    set.mockRestore();
    expect(await seen.at(-1)).toBe(1);
    account.setCurrentAccount("acct-b");
    expect(await queue.refusedNotice()).toBe(0);
    account.setCurrentAccount("acct-a");
    expect(await queue.refusedNotice()).toBe(1);
    await queue.clearRefusedNotice();
    expect(await queue.refusedNotice()).toBe(0);
    restart();
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a listener told of the change can already read the refusal", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => ({ kind: "rejected" });
    const seen: Promise<number>[] = [];
    const stop = queue.onQueueChange(() => seen.push(queue.refusedNotice()));
    await queue.drainQueue(NOON);
    stop();
    expect(await seen.at(-1)).toBe(1);
  });
});

describe("Send later never reports a save it did not make", () => {
  test("it rejects when the sign-in ends while saving", async () => {
    const write = device().set.bind(device());
    let ended = false;
    const set = jest.spyOn(device(), "set").mockImplementation((async (key: string, value: string) => {
      await write(key, value);
      if (!ended && key === filed.filedKey("acct-a", "context.feedback.queue.v1")) {
        ended = true;
        await write(filed.filedKey("acct-a", "context.feedback.queue.v1.session"), "another-sign-in");
      }
    }) as never);
    await expect(queue.enqueue(draft("a1", "acct-a"))).rejects.toThrow("not kept");
    set.mockRestore();
    expect(await queue.queuedCount()).toBe(0);
  });
});

describe("a report goes only as its writer", () => {
  test("a report waiting for A is not sent while B is signed in", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    account.setCurrentAccount("acct-b");
    await queue.drainQueue(NOON);
    expect(mockSent).toHaveLength(0);
    account.setCurrentAccount("acct-a");
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([{ clientReportId: "a1", as: "acct-a" }]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a send answered after its writer signed out writes nothing back", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    mockAnswer = async () => {
      await held;
      return { kind: "limited", retryAfterMs: 60_000 };
    };
    const run = queue.drainQueue(NOON);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await queue.forgetQueue();
    release();
    await run;
    expect(await queue.queuedCount()).toBe(0);
    await queue.drainQueue(NOON + 120_000);
    expect(mockSent).toHaveLength(0);
  });

  test("a send that is answered after a switch is recorded under the writer", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    mockAnswer = async () => {
      await held;
      return SENT;
    };
    const pending = queue.submit(draft("a1", "acct-a"), { online: true, now: NOON });
    await new Promise((resolve) => setTimeout(resolve, 0));
    account.setCurrentAccount("acct-b");
    release();
    await pending;
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(0);
    account.setCurrentAccount("acct-b");
    expect(await queue.queuedCount()).toBe(0);
  });
});

describe("restart", () => {
  test("waiting reports and the sign-out mark survive a restart", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    await queue.forgetQueue(); // A signs out: its mark changes
    await queue.submit(draft("a2", "acct-a"), OFFLINE);
    load(); // a fresh process: no memory of marks or sends
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(1);
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([{ clientReportId: "a2", as: "acct-a" }]);
  });

  test("a report kept as B does not appear after A restarts the app", async () => {
    account.setCurrentAccount("acct-b");
    await queue.submit(draft("b1", "acct-b"), OFFLINE);
    load();
    account.setCurrentAccount("acct-a");
    expect(await queue.queuedCount()).toBe(0);
    await queue.drainQueue(NOON);
    expect(mockSent).toHaveLength(0);
  });
});

describe("reports from before accounts were kept apart", () => {
  function legacy(items: unknown[], mark?: string) {
    device().set("context.feedback.queue.v1", JSON.stringify(items));
    if (mark !== undefined) device().set("context.feedback.queue.v1.session", mark);
  }

  test("each moves to its writer; one with no writer is deleted", async () => {
    legacy([draft("a1", "acct-a"), draft("b1", "acct-b"), draft("none", undefined)]);
    expect(await queue.queuedCount()).toBe(1);
    expect(await device().get("context.feedback.queue.v1")).toBeNull();
    account.setCurrentAccount("acct-b");
    expect(await queue.queuedCount()).toBe(1);
    account.setCurrentAccount("acct-a");
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([{ clientReportId: "a1", as: "acct-a" }]);
    account.setCurrentAccount("acct-b");
    expect(mockSent).toHaveLength(1);
    await queue.drainQueue(NOON);
    expect(mockSent.map((s) => s.clientReportId)).toEqual(["a1", "b1"]);
  });

  test("a report from an ended sign-in is not moved", async () => {
    legacy([draft("old", "acct-a", { session: "gone" })], "current");
    expect(await queue.queuedCount()).toBe(0);
    expect(await device().get("context.feedback.queue.v1")).toBeNull();
  });

  test("an unreadable old queue is kept, not deleted, and counts as an error", async () => {
    device().set("context.feedback.queue.v1", "{not json");
    await expect(queue.queuedCount()).rejects.toThrow();
    expect(await device().get("context.feedback.queue.v1")).toBe("{not json");
  });

  test("a sign-out clears the account's old reports too", async () => {
    legacy([draft("a1", "acct-a"), draft("b1", "acct-b")]);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    account.setCurrentAccount("acct-b");
    expect(await queue.queuedCount()).toBe(1);
  });
});

describe("storage failures keep what is already waiting", () => {
  test("a failed write adds nothing and removes nothing", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    const set = jest.spyOn(device(), "set").mockRejectedValueOnce(new Error("storage full"));
    await expect(queue.submit(draft("a2", "acct-a"), OFFLINE)).rejects.toThrow("storage full");
    set.mockRestore();
    expect(await queue.queuedCount()).toBe(1);
    await queue.drainQueue(NOON);
    expect(mockSent.map((s) => s.clientReportId)).toEqual(["a1"]);
  });

  test("a failed read rejects instead of looking empty, so nothing is overwritten", async () => {
    await queue.submit(draft("a1", "acct-a"), OFFLINE);
    const read = jest.spyOn(device(), "get").mockImplementation((async (key: string) => {
      if (key === filed.filedKey("acct-a", "context.feedback.queue.v1")) throw new Error("read failed");
      return null;
    }) as never);
    await expect(queue.submit(draft("a2", "acct-a"), OFFLINE)).rejects.toThrow("read failed");
    expect(await queue.queuedCount().catch(() => -1)).toBe(-1);
    read.mockRestore();
    expect(await queue.queuedCount()).toBe(1);
  });

  test("a report with no writer is refused rather than filed under whoever is signed in", async () => {
    await expect(queue.submit(draft("x", undefined), OFFLINE)).rejects.toThrow("no account");
    expect(await queue.queuedCount()).toBe(0);
  });
});

describe("the native copy keeps the queue and its mark", () => {
  test("filed keys and the old shared key are both kept", () => {
    const { isKept } = require("../features/offline/nativeCopy") as typeof import("../features/offline/nativeCopy");
    expect(isKept(filed.filedKey("acct-a", "context.feedback.queue.v1"))).toBe(true);
    expect(isKept(filed.filedKey("acct-a", "context.feedback.queue.v1.session"))).toBe(true);
    expect(isKept("context.feedback.queue.v1")).toBe(true);
  });
});
