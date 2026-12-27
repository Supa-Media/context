import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";

/**
 * A sign-out whose tab closes partway, keeping others' reports: whoever writes
 * the queue next finishes it, and so does the app as it starts. The store is
 * held at the exact step, as in `feedbackQueueRace.test.ts`.
 */

type Answer = { kind: "sent"; eventId: string } | { kind: "limited"; retryAfterMs: number } | { kind: "failed" };
type Queue = typeof import("../features/feedback/queue");

const QUEUE_KEY = "context.feedback.queue.v1";
const SESSION_KEY = "context.feedback.queue.v1.session";
const SENT: Answer = { kind: "sent", eventId: "7f2c9a1b00112233445566778899aabb" };

let mockAccount: string | null = "ada";
let mockAnswer: (id: string) => Answer | Promise<Answer> = () => SENT;
const mockSent: string[] = [];
let mockStore: KeyValueStore;

jest.mock("../features/feedback/transport", () => ({
  feedbackAccount: () => mockAccount,
  sendFeedbackReport: async (report: { clientReportId: string }) => {
    mockSent.push(report.clientReportId);
    return mockAnswer(report.clientReportId);
  },
}));
jest.mock("../features/offline/store", () => ({ openStore: () => mockStore }));

const held = new Map<string, string>();
/** Run once, as the store is asked for `key`, before it answers. */
let onGet: ((key: string) => void | Promise<void>) | null = null;

function openTab(): Queue {
  let queue: Queue | null = null;
  jest.isolateModules(() => {
    queue = require("../features/feedback/queue") as Queue;
  });
  return queue!;
}

function openSession(): typeof import("../features/feedback/queueSession") {
  let session: typeof import("../features/feedback/queueSession") | null = null;
  jest.isolateModules(() => {
    session = require("../features/feedback/queueSession");
  });
  return session!;
}

const report = (id: string, account: string | undefined = "ada") => ({
  clientReportId: id,
  account,
  message: "It jumped back",
  source: "menu" as const,
  screen: "/console/:context",
});
const stored = (): Array<{ clientReportId: string }> => JSON.parse(held.get(QUEUE_KEY) ?? "[]");
const storedIds = () => stored().map((item) => item.clientReportId);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
function gate<T = void>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (open = resolve));
  return { promise, open };
}

beforeEach(() => {
  held.clear();
  onGet = null;
  mockStore = {
    durable: true,
    get: async (key) => {
      await onGet?.(key);
      return held.get(key) ?? null;
    },
    set: async (key, value) => void held.set(key, value),
    remove: async (key) => void held.delete(key),
    keys: async () => [...held.keys()],
  };
  mockAccount = "ada";
  mockAnswer = () => SENT;
  mockSent.length = 0;
});
afterEach(() => {
  jest.restoreAllMocks();
});

/**
 * A sign-out is finished by whoever writes the queue next, so none of these
 * needs the tab that signed out to stay open.
 */
describe("a sign-out's tab closing before it has finished, keeping others' reports", () => {
  const never = () => new Promise<never>(() => {});

  afterEach(() => {
    Reflect.deleteProperty(globalThis.navigator, "locks");
  });

  async function waiting() {
    const [a, b] = [openTab(), openTab()];
    a.setKeepOtherReports(true);
    b.setKeepOtherReports(true);
    await a.enqueue(report("mine"));
    await a.enqueue(report("theirs", "grace"));
    return [a, b] as const;
  }

  /** Hold the next write of the queue, with what it read before. */
  function holdNextWrite() {
    const reached = gate();
    const release = gate();
    const set = mockStore.set;
    mockStore.set = async (key, value) => {
      if (key === QUEUE_KEY) {
        mockStore.set = set;
        reached.open();
        await release.promise;
      }
      await set(key, value);
    };
    return { reached: reached.promise, release: release.open };
  }

  test("while another tab is mid-write, the signed-out account's report does not stay", async () => {
    // Tab B holds its turn; tab A closes while still in line for it.
    let last: Promise<unknown> = Promise.resolve();
    let closed = false;
    Object.defineProperty(globalThis.navigator, "locks", {
      configurable: true,
      value: {
        request<R>(_name: string, _options: { signal: AbortSignal }, run: () => Promise<R>): Promise<R> {
          if (closed) return never();
          const mine = last.then(run);
          last = mine.catch(() => {});
          return mine;
        },
      },
    });
    const [a, b] = await waiting();
    const write = holdNextWrite();
    const editing = b.discard("no-such-report");
    await write.reached;
    closed = true;
    void a.forgetQueue();
    await settle();
    write.release();
    await editing;
    expect(storedIds()).toEqual(["theirs"]);
  });

  test("nor after two sign-outs while that write was held", async () => {
    const [a, b] = await waiting();
    const write = holdNextWrite();
    const editing = b.discard("no-such-report");
    await write.reached;
    await a.forgetQueue();
    mockAccount = "grace";
    await a.forgetQueue();
    write.release();
    await editing;
    expect(storedIds()).toEqual([]);
  });

  test("a write that lands with nobody left to check it goes as the app next starts", async () => {
    const [a] = await waiting();
    const before = held.get(QUEUE_KEY)!;
    await a.forgetQueue();
    held.set(QUEUE_KEY, before);
    await openSession().prune();
    expect(storedIds()).toEqual(["theirs"]);
  });

  test("the others' reports are not lost, and still go to their writer", async () => {
    const [a] = await waiting();
    mockStore.set = ((set) => async (key: string, value: string) => (key === QUEUE_KEY ? never() : set(key, value)))(
      mockStore.set,
    );
    const set = mockStore.set;
    void a.forgetQueue();
    await settle();
    mockStore.set = async (key, value) => (key === QUEUE_KEY ? void held.set(key, value) : set(key, value));
    mockAccount = "grace";
    await openTab().drainQueue();
    expect(mockSent).toEqual(["theirs"]);
  });

  test("a report saved naming only its writer is deleted with that writer's", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await queue.enqueue({ ...report("old"), account: undefined, writerId: "ada" });
    await queue.enqueue({ ...report("other"), account: undefined, writerId: "grace" });
    expect(await queue.queuedCount()).toBe(1);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(storedIds()).toEqual(["other"]);
  });

  test("before the flag answers, a sign-out goes by what it last said on this device", async () => {
    await waiting();
    const later = openTab();
    await later.recallKeepOtherReports();
    await later.forgetQueue();
    expect(storedIds()).toEqual(["theirs"]);
  });

  test("an answer already given is not overwritten by the remembered one", async () => {
    const [a] = await waiting();
    const later = openTab();
    a.setKeepOtherReports(true);
    later.setKeepOtherReports(false);
    held.set(`${QUEUE_KEY}.keep-others`, "1");
    await later.recallKeepOtherReports();
    await later.forgetQueue();
    expect(storedIds()).toEqual([]);
  });
});

/** Held at its write, the clean-up must not undo a sign-out made meanwhile. */
test("a sign-out made while the clean-up is writing is not undone by it", async () => {
  const [a, b] = [openTab(), openTab()];
  a.setKeepOtherReports(true);
  b.setKeepOtherReports(true);
  await a.enqueue(report("first", "ada"));
  await a.enqueue(report("second", "grace"));
  await a.enqueue(report("third", "lin"));
  const before = held.get(QUEUE_KEY)!;
  await a.forgetQueue();
  held.set(QUEUE_KEY, before);
  const reached = gate();
  const release = gate();
  const set = mockStore.set;
  mockStore.set = async (key, value) => {
    if (key === QUEUE_KEY) {
      mockStore.set = set;
      reached.open();
      await release.promise;
    }
    await set(key, value);
  };
  const cleaning = openSession().prune();
  await reached.promise;
  mockAccount = "grace";
  await b.forgetQueue();
  release.open();
  await cleaning;
  expect(storedIds()).toEqual(["third"]);
}, 30_000);

test("a kept report still goes after its account is joined into one that signed out here", async () => {
  const queue = openTab();
  queue.setKeepOtherReports(true);
  await queue.enqueue(report("adas", "ada"));
  mockAccount = "grace";
  await queue.forgetQueue();
  await settle();
  await queue.moveQueuedReports("ada", "grace");
  expect(storedIds()).toEqual(["adas"]);
  await queue.drainQueue();
  expect(mockSent).toEqual(["adas"]);
});

test("a report saved while the clean-up is reading is not written over", async () => {
  const [a, b] = [openTab(), openTab()];
  a.setKeepOtherReports(true);
  await a.enqueue(report("mine"));
  const before = held.get(QUEUE_KEY)!;
  await a.forgetQueue();
  held.set(QUEUE_KEY, before);
  const reached = gate();
  const release = gate();
  onGet = async (key) => {
    if (!key.includes(".gone.")) return;
    onGet = null;
    reached.open();
    await release.promise;
  };
  const cleaning = openSession().prune();
  await reached.promise;
  mockAccount = "grace";
  await b.enqueue(report("new", "grace"));
  release.open();
  await cleaning;
  expect(storedIds()).toEqual(["new"]);
});

test("a mark the store cannot read deletes nothing", async () => {
  const queue = openTab();
  await queue.forgetQueue();
  await queue.enqueue(report("mine"));
  mockStore.getOrThrow = async () => {
    throw new Error("unreadable");
  };
  const get = mockStore.get;
  mockStore.get = async (key) => (key === SESSION_KEY ? null : get(key));
  await expect(openSession().prune()).rejects.toThrow("unreadable");
  expect(storedIds()).toEqual(["mine"]);
});
