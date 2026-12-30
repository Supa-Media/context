import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";
import { filedKey } from "../features/offline/filed";

/**
 * The feedback queue across a sign-out: it is emptied, and it stays empty with
 * a send under way, two tabs open, or a store that fails or never answers.
 *
 * Every "tab" is its own copy of the queue module over one shared store, which
 * is what two tabs of a browser are.
 */

type Answer = { kind: "sent"; eventId: string } | { kind: "limited"; retryAfterMs: number } | { kind: "failed" } | { kind: "rejected" };
type Queue = typeof import("../features/feedback/queue");
type SignOut = typeof import("../features/offline/signOut");
type Epoch = typeof import("../features/offline/epoch");

const QUEUE_KEY = "context.feedback.queue.v1";
/** The signed-in account in every tab, and where its queue is kept on the device. */
const ACCOUNT = "acct-a";
const FILED = filedKey(ACCOUNT, QUEUE_KEY);
const SESSION_KEY = "context.feedback.queue.v1.session";
const SENT: Answer = { kind: "sent", eventId: "7f2c9a1b00112233445566778899aabb" };
const LATER: Answer = { kind: "limited", retryAfterMs: 3_600_000 };

const mockShared: {
  store: KeyValueStore;
  sent: Record<string, unknown>[];
  answer: (id: string) => Answer | Promise<Answer>;
} = { store: null as never, sent: [], answer: () => SENT };

jest.mock("../features/feedback/transport", () => ({
  sendFeedbackReport: async (report: { clientReportId: string }) => {
    mockShared.sent.push(report);
    return mockShared.answer(report.clientReportId);
  },
}));
jest.mock("../features/offline/store", () => {
  const { filedStore } = jest.requireActual<typeof import("../features/offline/filed")>("../features/offline/filed");
  return {
    openStore: () => filedStore(mockShared.store),
    openStoreAs: (account: string | null) => filedStore(mockShared.store, account),
    openDeviceStore: () => mockShared.store,
  };
});
jest.mock("../features/offline/mailStore", () => ({ openMailStore: () => mockShared.store }));

/** A store that survives, and that can be told to refuse or never answer. */
function deviceStore() {
  const held = new Map<string, string>();
  const trouble: { set?: "fails" | "hangs"; remove?: "fails" | "hangs" } = {};
  const act = async (how: "fails" | "hangs" | undefined, work: () => void) => {
    if (how === "hangs") return new Promise<void>(() => {});
    if (how === "fails") throw new Error("the store refused");
    work();
  };
  const store: KeyValueStore = {
    durable: true,
    get: async (key) => held.get(key) ?? null,
    set: (key, value) => act(trouble.set, () => void held.set(key, value)),
    remove: (key) => act(trouble.remove, () => void held.delete(key)),
    keys: async () => [...held.keys()],
  };
  return { store, held, trouble };
}

let device: ReturnType<typeof deviceStore>;

function openTab(): { queue: Queue; signOut: SignOut; epoch: Epoch } {
  let tab: { queue: Queue; signOut: SignOut; epoch: Epoch } | null = null;
  jest.isolateModules(() => {
    const account = require("../features/offline/account") as typeof import("../features/offline/account");
    account.setCurrentAccount(ACCOUNT);
    tab = {
      queue: require("../features/feedback/queue") as Queue,
      signOut: require("../features/offline/signOut") as SignOut,
      epoch: require("../features/offline/epoch") as Epoch,
    };
  });
  return tab!;
}

function report(id: string, over: object = {}) {
  return { clientReportId: id, message: "It jumped back", source: "menu" as const, screen: "/console/:context", writerId: ACCOUNT, ...over };
}

function held(): { promise: Promise<Answer>; answer: (value: Answer) => void } {
  let answer!: (value: Answer) => void;
  const promise = new Promise<Answer>((resolve) => (answer = resolve));
  return { promise, answer };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const sentIds = () => mockShared.sent.map((item) => item.clientReportId);

beforeEach(() => {
  device = deviceStore();
  mockShared.store = device.store;
  mockShared.sent = [];
  mockShared.answer = () => SENT;
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("signing out with reports waiting", () => {
  test("does not send waiting reports when the session mark cannot be read", async () => {
    const { queue } = openTab();
    await queue.enqueue(report("a"));
    device.store.getOrThrow = async (key) => {
      if (key.endsWith(".session")) throw new Error("session read failed");
      return device.held.get(key) ?? null;
    };
    await queue.drainQueue();
    expect(sentIds()).toEqual([]);
    expect(device.held.get(FILED)).toContain('"clientReportId":"a"');
  });

  test("empties the queue", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    expect(await queue.queuedCount()).toBe(1);
    expect((await signOut.forgetReports()).verdict).toBe("cleared");
    expect(await queue.queuedCount()).toBe(0);
    expect(device.held.has(FILED)).toBe(false);
    await queue.drainQueue();
    expect(sentIds()).toEqual([]);
  });

  test("in the middle of a send, the run ends there", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    await queue.enqueue(report("b"));
    const first = held();
    mockShared.answer = () => first.promise;
    const run = queue.drainQueue();
    await settle();
    expect(sentIds()).toEqual(["a"]);

    await signOut.forgetReports();
    first.answer(SENT);
    await run;
    expect(sentIds()).toEqual(["a"]);
    expect(device.held.has(FILED)).toBe(false);
  });

  test("an answer that arrives afterwards changes nothing", async () => {
    const { queue, signOut } = openTab();
    const first = held();
    mockShared.answer = () => first.promise;
    const direct = queue.submit(report("a"), { online: true });
    await settle();
    await signOut.forgetReports();
    first.answer(LATER);
    await direct;
    expect(device.held.has(FILED)).toBe(false);

    await queue.enqueue(report("b"));
    const second = held();
    mockShared.answer = () => second.promise;
    const run = queue.drainQueue();
    await settle();
    await signOut.forgetReports();
    second.answer(LATER);
    await run;
    expect(device.held.has(FILED)).toBe(false);
  });

  test.each([SENT, { kind: "rejected" } as const])("a late direct $kind cannot discard a new session's matching report", async (answer) => {
    const { queue, signOut } = openTab();
    const first = held();
    mockShared.answer = () => first.promise;
    const direct = queue.submit(report("same"), { online: true });
    await settle();
    await signOut.forgetReports();
    await queue.enqueue(report("same"));
    first.answer(answer);
    await direct;
    expect(await queue.queuedCount()).toBe(1);
  });

  test.each([SENT, { kind: "rejected" } as const])("a late queued $kind cannot discard a new session's matching report", async (answer) => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("same"));
    const first = held();
    mockShared.answer = () => first.promise;
    const run = queue.drainQueue();
    await settle();
    await signOut.forgetReports();
    await queue.enqueue(report("same"));
    first.answer(answer);
    await run;
    expect(await queue.queuedCount()).toBe(1);
  });

  test("a second tab's run ends too", async () => {
    const here = openTab();
    const there = openTab();
    await there.queue.enqueue(report("a"));
    await there.queue.enqueue(report("b"));
    const first = held();
    mockShared.answer = () => first.promise;
    const run = there.queue.drainQueue();
    await settle();
    await here.signOut.forgetReports();
    first.answer(LATER);
    await run;
    expect(sentIds()).toEqual(["a"]);
    expect(device.held.has(FILED)).toBe(false);
  });

  test("offline, the clear made when the session ends covers what came in between", async () => {
    const { queue, signOut } = openTab();
    await signOut.forgetReports();
    await queue.submit(report("a"), { online: false });
    expect(await queue.queuedCount()).toBe(1);
    await signOut.forgetReports();
    await queue.drainQueue();
    expect(sentIds()).toEqual([]);
    expect(device.held.has(FILED)).toBe(false);
  });

  test("a removal that fails is reported, and the queue still counts as empty", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    device.trouble.remove = "fails";
    expect((await signOut.forgetReports()).verdict).toBe("left-behind");
    expect(await queue.queuedCount()).toBe(0);
    await queue.drainQueue();
    await openTab().queue.drainQueue();
    expect(sentIds()).toEqual([]);
  });

  test("a mark the store refuses still counts in this tab", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    device.trouble.set = "fails";
    device.trouble.remove = "fails";
    expect((await signOut.forgetReports()).verdict).toBe("left-behind");
    await queue.drainQueue();
    expect(sentIds()).toEqual([]);
  });

  test("a store that never answers is given up on after two seconds", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    device.trouble.remove = "hangs";
    jest.useFakeTimers();
    const cleared = signOut.forgetReports();
    await jest.advanceTimersByTimeAsync(2_000);
    expect((await cleared).verdict).toBe("unmeasured");
    jest.useRealTimers();
    device.trouble.remove = undefined;
    await queue.drainQueue();
    expect(sentIds()).toEqual([]);
    expect(device.held.has(FILED)).toBe(false);
  });

  test("the whole sign-out reports the worse of its two clears", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    const real = device.store.remove;
    device.store.remove = (key) => (key === FILED ? Promise.reject(new Error("no")) : real(key));
    expect((await signOut.forgetForSignOut()).verdict).toBe("left-behind");
  });
});

describe("after a sign-out", () => {
  test("new reports go, even while an old send never answers", async () => {
    const { queue, signOut } = openTab();
    await queue.enqueue(report("a"));
    mockShared.answer = () => new Promise<Answer>(() => {});
    void queue.drainQueue();
    await settle();
    await signOut.forgetReports();
    mockShared.answer = () => SENT;
    await queue.enqueue(report("b"));
    expect(await queue.queuedCount()).toBe(1);
    await queue.drainQueue();
    expect(sentIds()).toEqual(["a", "b"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a report an older tab wrote on the old shared key after a sign-out is dropped, never sent", async () => {
    const { queue, signOut } = openTab();
    await signOut.forgetReports();
    device.held.set(QUEUE_KEY, JSON.stringify([report("old")]));
    device.held.set(SESSION_KEY, "ended-before-update");
    await queue.enqueue(report("b"));
    expect(await queue.queuedCount()).toBe(1);
    await queue.drainQueue();
    expect(sentIds()).toEqual(["b"]);
    expect(device.held.has(QUEUE_KEY)).toBe(false);
  });
});

describe("with nobody signing out", () => {
  test("reports go as they always have, one from before this version included", async () => {
    device.held.set(QUEUE_KEY, JSON.stringify([report("old")]));
    const { queue } = openTab();
    await queue.enqueue(report("new"));
    expect(await queue.queuedCount()).toBe(2);
    await queue.drainQueue();
    expect(sentIds()).toEqual(["old", "new"]);
    expect(device.held.has(FILED)).toBe(false);
  });

  test("the writer reaches the transport but the session mark stays on the device", async () => {
    const { queue } = openTab();
    await queue.enqueue(report("a", { writerId: ACCOUNT }));
    expect(JSON.parse(device.held.get(FILED)!)[0].writerId).toBe(ACCOUNT);
    await queue.drainQueue();
    expect(mockShared.sent[0]).toHaveProperty("writerId", ACCOUNT);
    expect(mockShared.sent[0]).not.toHaveProperty("session");
  });

  test("two reports kept at the same moment are both kept", async () => {
    const { queue } = openTab();
    await Promise.all([queue.enqueue(report("a")), queue.enqueue(report("b"))]);
    expect(await queue.queuedCount()).toBe(2);
  });

  test("ending the session without a sign-out ends the run and keeps the queue", async () => {
    const { queue, epoch } = openTab();
    await queue.enqueue(report("a"));
    await queue.enqueue(report("b"));
    const first = held();
    mockShared.answer = () => first.promise;
    const run = queue.drainQueue();
    await settle();
    epoch.endSession();
    first.answer(SENT);
    await run;
    expect(sentIds()).toEqual(["a"]);
    expect(await queue.queuedCount()).toBe(1);
  });
});
