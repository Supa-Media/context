import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { KeyValueStore } from "../features/offline/memory";

/**
 * A waiting report when the account or the sign-in changes partway: between
 * two of the queue's own steps, and at a sign-out on a shared device.
 *
 * Each case holds the store or the send at the exact step, so nothing here
 * depends on timing.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   the account is looked at before the last sign-in check, not after        1
 *   a kept report is dropped with the sign-in it was queued under            2
 *   a kept report naming no account is sent                                  1
 *   signing out keeps the signed-out account's reports too                   4
 *   the queue is read after an edit under way, not before                    1
 *   what stays cannot be written and is not deleted                          1
 *   the second clear forgets that the first kept others' reports             1
 *   a save is not checked against the sign-in afterwards                     4
 *   a failed send is saved under the sign-in read after it                   2
 *
 * With `signOutWithWork.test.ts`:
 *
 *   an unnamed sign-out keeps everything while the flag is on                1
 *   an unnamed sign-out counts no report to warn about                       1
 *   the second clear looks the account up again                              3
 *   the sign-out flow's second clear is not marked as finishing              1
 *   a full device is not retried without pictures                            1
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

test("an account switch while the sign-in is being checked, just before delivery, sends nothing", async () => {
  const queue = openTab();
  await queue.enqueue(report("a"));
  // The run reads the queue, then reads it again for the report it is about to
  // send. The sign-in check after that second read is the last wait.
  let queueReads = 0;
  onGet = (key) => {
    if (key === QUEUE_KEY) queueReads += 1;
    else if (key === SESSION_KEY && queueReads === 2) mockAccount = "grace";
  };
  await queue.drainQueue();
  expect(queueReads).toBeGreaterThanOrEqual(2);
  expect(mockSent).toEqual([]);
  expect(storedIds()).toEqual(["a"]);
});

describe("a send that fails after sign-out", () => {
  test.each([false, true])("is not put back on the device (keeping others: %s)", async (keeping) => {
    const queue = openTab();
    queue.setKeepOtherReports(keeping);
    const send = gate<Answer>();
    mockAnswer = () => send.promise;
    const outcome = queue.submit(report("a"), { online: true });
    await settle();
    await queue.forgetQueue();
    send.open({ kind: "failed" });
    expect(await outcome).toEqual({ kind: "failed", saved: false });
    expect(storedIds()).toEqual([]);
  });
});

describe("a write skipped because the sign-in ended", () => {
  /** Sign out while the edit that would save the report is reading the queue. */
  async function signOutDuringSave(answer: Answer) {
    const queue = openTab();
    mockAnswer = () => answer;
    const reading = gate();
    const release = gate();
    onGet = async (key) => {
      if (key !== QUEUE_KEY) return;
      onGet = null;
      reading.open();
      await release.promise;
    };
    const outcome = queue.submit(report("a"), { online: true });
    const result = outcome.then((value) => value, (error: Error) => error);
    await reading.promise;
    await queue.forgetQueue();
    release.open();
    return result;
  }

  test("a failed send is not reported as saved", async () => {
    expect(await signOutDuringSave({ kind: "failed" })).toEqual({ kind: "failed", saved: false });
    expect(storedIds()).toEqual([]);
  });

  test("nor is one over the day's limit", async () => {
    expect(await signOutDuringSave({ kind: "limited", retryAfterMs: 1000 })).toBeInstanceOf(Error);
    expect(storedIds()).toEqual([]);
  });
});

describe("signing out with another account's report waiting", () => {
  async function threeWaiting(queue: Queue) {
    await queue.enqueue(report("mine", "ada"));
    await queue.enqueue(report("theirs", "grace"));
    await queue.enqueue({ ...report("unknown"), account: undefined });
  }

  test("with the flag off it deletes everything, as before", async () => {
    const queue = openTab();
    await threeWaiting(queue);
    expect(await queue.queuedCount()).toBe(3);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(held.has(QUEUE_KEY)).toBe(false);
  });

  test("with it on, only the signed-out account's reports are counted and deleted", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    expect(await queue.queuedCount()).toBe(1);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(storedIds()).toEqual(["theirs", "unknown"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("what stays goes once, only when its writer is back, in this tab or another", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    await queue.forgetQueue();
    // The second clear, after the session has really ended and nobody is named.
    mockAccount = null;
    queue.setKeepOtherReports(false);
    await queue.forgetQueue({ finishing: true });
    expect(storedIds()).toEqual(["theirs", "unknown"]);
    mockAccount = "ada";
    await openTab().drainQueue();
    expect(mockSent).toEqual([]);
    expect(storedIds()).toEqual(["theirs", "unknown"]);
    mockAccount = "grace";
    await openTab().drainQueue();
    await openTab().drainQueue();
    expect(mockSent).toEqual(["theirs"]);
    // Nobody can say who wrote it, so it never goes out under somebody's name.
    expect(storedIds()).toEqual(["unknown"]);
  });

  test("the next sign-out deletes a kept report that is now the signed-out account's", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    await queue.forgetQueue();
    mockAccount = "grace";
    expect(await queue.queuedCount()).toBe(1);
    await queue.forgetQueue();
    expect(storedIds()).toEqual(["unknown"]);
  });

  test("turning the flag off again makes the next sign-out delete everything", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    await queue.forgetQueue();
    queue.setKeepOtherReports(false);
    mockAccount = "grace";
    await queue.forgetQueue();
    expect(held.has(QUEUE_KEY)).toBe(false);
  });

  test("an edit writing as the sign-out starts does not lose the other account's report", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    // Hold the edit's own write: it has already checked the sign-in.
    const writing = gate();
    const release = gate();
    const set = mockStore.set;
    mockStore.set = async (key, value) => {
      if (key === QUEUE_KEY) {
        mockStore.set = set;
        writing.open();
        await release.promise;
      }
      return set(key, value);
    };
    const edit = queue.enqueue(report("late", "ada"));
    await writing.promise;
    const cleared = queue.forgetQueue();
    await settle();
    release.open();
    await Promise.all([edit, cleared]);
    expect(storedIds()).toEqual(["theirs", "unknown"]);
  });

  test("if the app cannot tell who is signing out, all are counted and all are deleted", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    mockAccount = null;
    // Counted, so the person is warned before they go.
    expect(await queue.queuedCount()).toBe(3);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(held.has(QUEUE_KEY)).toBe(false);
    await queue.forgetQueue({ finishing: true });
    mockAccount = "ada";
    await openTab().drainQueue();
    expect(mockSent).toEqual([]);
  });

  test("the second clear deletes what the writer saved while the session was ending", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    await queue.forgetQueue();
    await queue.enqueue(report("while-ending", "ada"));
    mockAccount = null;
    await queue.forgetQueue({ finishing: true });
    expect(storedIds()).toEqual(["theirs", "unknown"]);
  });

  test("a full device keeps the others' words and drops their pictures", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    const screenshot = { base64: "AAAA", contentType: "image/png" };
    await queue.enqueue(report("mine", "ada"));
    await queue.enqueue({ ...report("theirs", "grace"), screenshot });
    const set = mockStore.set;
    mockStore.set = async (key, value) => {
      if (value.includes("screenshot")) throw new Error("full");
      return set(key, value);
    };
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(storedIds()).toEqual(["theirs"]);
    expect(stored()[0]).not.toHaveProperty("screenshot");
  });

  test("a store that cannot be read is never reported as cleared", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    mockStore.get = async () => {
      throw new Error("unreadable");
    };
    mockStore.remove = async () => {
      throw new Error("refused");
    };
    await expect(queue.forgetQueue()).rejects.toThrow("unreadable");
  });

  test("if what stays cannot be written back, everything is deleted", async () => {
    const queue = openTab();
    queue.setKeepOtherReports(true);
    await threeWaiting(queue);
    mockStore.set = async () => {
      throw new Error("full");
    };
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(held.has(QUEUE_KEY)).toBe(false);
  });
});

/**
 * Two tabs of one browser: each has its own copy of the queue's module, and
 * they share the store and the browser's lock manager. Tab B is held partway
 * through an edit while tab A signs out.
 */
describe("a second tab editing while this one signs out, keeping others' reports", () => {
  /** The browser's Web Locks, as far as the queue uses them: exclusive, first come first served. */
  function lockManager() {
    let last: Promise<unknown> = Promise.resolve();
    return {
      request<R>(_name: string, _options: { signal: AbortSignal }, run: () => Promise<R>): Promise<R> {
        const mine = last.then(run);
        last = mine.catch(() => {});
        return mine;
      },
    };
  }
  beforeEach(() => {
    Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: lockManager() });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis.navigator, "locks");
  });

  async function twoTabs() {
    const [a, b] = [openTab(), openTab()];
    a.setKeepOtherReports(true);
    b.setKeepOtherReports(true);
    await a.enqueue(report("mine"));
    await a.enqueue(report("theirs", "grace"));
    await a.enqueue({ ...report("nobody"), account: undefined });
    return [a, b] as const;
  }

  /**
   * Hold tab B's edit as it writes, with what it read before the sign-out, sign
   * tab A out, then let B's write land.
   */
  test("its write landing after the sign-out: the others' reports stay and only the signed-out account's go", async () => {
    const [a, b] = await twoTabs();
    const reached = gate();
    const release = gate();
    const set = mockStore.set;
    let holding = true;
    mockStore.set = async (key, value) => {
      if (holding && key === QUEUE_KEY) {
        holding = false;
        reached.open();
        await release.promise;
      }
      await set(key, value);
    };
    const editing = b.discard("no-such-report");
    await reached.promise;
    const leaving = a.forgetQueue();
    await settle();
    release.open();
    await editing;
    expect(await leaving).toEqual({ left: 0 });
    expect(storedIds()).toEqual(["theirs", "nobody"]);
  });

  test("signing out with the flag on but nobody named still clears everything, after that write", async () => {
    const [a, b] = await twoTabs();
    const reached = gate();
    const release = gate();
    const set = mockStore.set;
    let holding = true;
    mockStore.set = async (key, value) => {
      if (holding && key === QUEUE_KEY) {
        holding = false;
        reached.open();
        await release.promise;
      }
      await set(key, value);
    };
    const editing = b.discard("no-such-report");
    await reached.promise;
    mockAccount = null;
    const leaving = a.forgetQueue();
    await settle();
    release.open();
    await editing;
    expect(await leaving).toEqual({ left: 0 });
    expect(storedIds()).toEqual([]);
  });

  test("its write landing after the sign-out gave up waiting: the signed-out account's report does not come back", async () => {
    // As the browser does it: a place in line that is given up is left.
    let last: Promise<unknown> = Promise.resolve();
    Object.defineProperty(globalThis.navigator, "locks", {
      configurable: true,
      value: {
        request<R>(_name: string, { signal }: { signal: AbortSignal }, run: () => Promise<R>): Promise<R> {
          const ahead = last;
          const mine = new Promise<R>((resolve, reject) => {
            let gaveUp = false;
            signal.addEventListener("abort", () => {
              gaveUp = true;
              reject(new Error("aborted"));
            });
            void ahead.then(() => {
              if (!gaveUp) run().then(resolve, reject);
            });
          });
          last = Promise.allSettled([ahead, mine]);
          return mine;
        },
      },
    });
    const [a, b] = await twoTabs();
    const reached = gate();
    const release = gate();
    const set = mockStore.set;
    let holding = true;
    mockStore.set = async (key, value) => {
      if (holding && key === QUEUE_KEY) {
        holding = false;
        reached.open();
        await release.promise;
      }
      await set(key, value);
    };
    const editing = b.discard("no-such-report");
    await reached.promise;
    // Answers only once it has stopped waiting for tab B.
    expect(await a.forgetQueue()).toEqual({ left: 0 });
    release.open();
    await editing;
    expect(storedIds()).not.toContain("mine");
  });

  test("a tab that never lets go does not hold up the sign-out", async () => {
    const [a] = await twoTabs();
    Object.defineProperty(globalThis.navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
      },
    });
    expect(await a.forgetQueue()).toEqual({ left: 0 });
    expect(storedIds()).toEqual(["theirs", "nobody"]);
  });
});

/**
 * With the flag off the tabs still take turns at edits, so one cannot drop the
 * other's report; signing out stays as it was and waits for nobody.
 */
describe("two tabs with the flag off", () => {
  /** Exclusive, first come first served, as the browser's Web Locks are. */
  function lockManager() {
    let last: Promise<unknown> = Promise.resolve();
    return {
      request<R>(_name: string, _options: { signal: AbortSignal }, run: () => Promise<R>): Promise<R> {
        const mine = last.then(run);
        last = mine.catch(() => {});
        return mine;
      },
    };
  }
  beforeEach(() => {
    Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: lockManager() });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis.navigator, "locks");
  });

  /** Hold the next queue write, which has already read what it writes back. */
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
      return set(key, value);
    };
    return { reached: reached.promise, release: () => release.open() };
  }

  test("a second tab's edit does not drop a report this one has just saved", async () => {
    const [a, b] = [openTab(), openTab()];
    const write = holdNextWrite();
    const editing = b.enqueue(report("theirs-first"));
    await write.reached;
    const saving = a.enqueue(report("just-saved"));
    await settle();
    write.release();
    await Promise.all([editing, saving]);
    expect(storedIds()).toEqual(["theirs-first", "just-saved"]);
  });

  test("signing out does not wait for another tab's turn, and that tab's late write is cleared", async () => {
    const [a, b] = [openTab(), openTab()];
    await a.enqueue(report("mine"));
    const write = holdNextWrite();
    const editing = b.enqueue(report("late"));
    await write.reached;
    const leaving = a.forgetQueue();
    await settle();
    expect(held.has(QUEUE_KEY)).toBe(false);
    write.release();
    await Promise.all([editing, leaving]);
    expect(storedIds()).toEqual([]);
  });
});

test("after two accounts are joined, a waiting report goes under the one that remains", async () => {
  const queue = openTab();
  await queue.enqueue(report("mine", "ada"));
  await queue.enqueue(report("theirs", "grace"));
  await queue.moveQueuedReports("ada", "older");
  mockAccount = "older";
  await queue.drainQueue();
  expect(mockSent).toEqual(["mine"]);
  expect(storedIds()).toEqual(["theirs"]);
});

/** An earlier build's row: the writer under `writerId`, and no `account`. */
describe("a report saved by an earlier build, which names its writer only", () => {
  const earlier = () =>
    held.set(QUEUE_KEY, JSON.stringify([{ ...report("old"), account: undefined, writerId: "ada" }]));

  test("is not sent under another account", async () => {
    earlier();
    mockAccount = "grace";
    await openTab().drainQueue();
    expect(mockSent).toEqual([]);
    mockAccount = "ada";
    await openTab().drainQueue();
    expect(mockSent).toEqual(["old"]);
  });

  test("is counted and deleted when its writer signs out, keeping others'", async () => {
    earlier();
    const queue = openTab();
    queue.setKeepOtherReports(true);
    expect(await queue.queuedCount()).toBe(1);
    expect(await queue.forgetQueue()).toEqual({ left: 0 });
    expect(storedIds()).toEqual([]);
  });

  test("is not read as cleared when it cannot be deleted", async () => {
    earlier();
    const queue = openTab();
    queue.setKeepOtherReports(true);
    mockStore.remove = async () => {
      throw new Error("refused");
    };
    expect(await queue.forgetQueue()).toEqual({ left: 1 });
  });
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
