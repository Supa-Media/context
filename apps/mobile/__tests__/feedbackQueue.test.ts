import { beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * In-app feedback: what a report is allowed to be, and what happens to it when
 * it cannot go.
 *
 * The promise on the report screen is that a report is never lost to a bad
 * connection — offline, past the day's limit, or a send that failed all leave
 * it on the device, without the person choosing to, until the server has taken
 * it or the person deletes it. The limit
 * itself is the server's; here it is only obeyed: a report the server said
 * must wait is held until the time it named. Against an in-memory store and a
 * fake transport, so a regression is a red test rather than a tester's report
 * that vanished.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   a failed send is discarded from the queue                             1
 *   a limited report is not held (sent again at once)                     2
 *   a rejected report blocks the queue instead of leaving it              1
 *   a failed send is not saved                                             3
 *   a retry goes under a new id                                            4
 *   a report deleted during a run is still sent                            1
 *   a held report comes back after it was deleted                          1
 *   two changes at once overwrite each other                               3
 *   one failing report holds up the rest                                   1
 *   a waiting report goes whichever account is signed in                   6
 *   a waiting report goes while the account is not known                   2
 *   the account is looked at once per run, not before each send            1
 *   a report saved without an account is held                              1
 *   a new report with no known account is not sent                         1
 *   a new report with no known account is not saved                        3
 *   its writer is saved as it was before a join                            1
 */

type MockResult =
  | { kind: "sent"; eventId: string }
  | { kind: "limited"; retryAfterMs: number }
  | { kind: "failed" }
  | { kind: "rejected" };

const mockSent: Array<{ clientReportId: string; activity?: string; screenshot?: unknown }> = [];
let mockAccount: string | null = "ada";
let mockAnswer: (id: string) => MockResult = () => ({ kind: "sent", eventId: "7f2c9a1b00112233445566778899aabb" });

jest.mock("../features/feedback/transport", () => ({
  feedbackAccount: () => mockAccount,
  sendFeedbackReport: async (report: { clientReportId: string; activity?: string; screenshot?: unknown }) => {
    const answer = mockAnswer(report.clientReportId);
    if (answer.kind === "sent") mockSent.push(report);
    return answer;
  },
}));

jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>(
    "../features/offline/memory",
  );
  const store = memoryStore();
  return { openStore: () => store, __store: store };
});

const queue = require("../features/feedback/queue") as typeof import("../features/feedback/queue");
const model = require("../features/feedback/model") as typeof import("../features/feedback/model");
const accounts = require("../features/offline/account") as typeof import("../features/offline/account");
const storeModule = require("../features/offline/store") as { __store: import("../features/offline/memory").KeyValueStore };

function draft(id: string, over: Partial<import("../features/feedback/model").FeedbackDraft> = {}) {
  return { clientReportId: id, account: "ada", message: "It jumped back", source: "menu" as const, screen: "/console/:context", ...over };
}

const NOON = new Date(2026, 8, 29, 12, 0, 0).getTime();

const SENT = () => ({ kind: "sent" as const, eventId: "7f2c9a1b00112233445566778899aabb" });

beforeEach(async () => {
  mockSent.length = 0;
  mockAnswer = SENT;
  mockAccount = "ada";
  for (const key of await storeModule.__store.keys()) await storeModule.__store.remove(key);
});

describe("the report's own rules", () => {
  test("a report needs words, and not too many", () => {
    expect(model.canSubmit("")).toBe(false);
    expect(model.canSubmit("   \n ")).toBe(false);
    expect(model.canSubmit("The board lost my card")).toBe(true);
    expect(model.canSubmit("x".repeat(model.MESSAGE_MAX + 1))).toBe(false);
  });

  test("the code shown after sending is the Sentry event id's first six", () => {
    expect(model.reportCode("7f2c9a1b00112233")).toBe("FB-7F2C9A");
    expect(model.reportCode("abcdef0123456789")).toBe("FB-ABCDEF");
  });

  test("base64 round-trips the screenshot bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    expect(Array.from(model.base64ToBytes(model.bytesToBase64(bytes)))).toEqual(Array.from(bytes));
  });
});

describe("sending, and keeping what cannot go", () => {
  test("a report another tab sends is announced here, and one sent here is told to other tabs", async () => {
    const delivered = () => new Promise((resolve) => setTimeout(resolve, 50));
    const otherTab = new BroadcastChannel("context.feedback.settled");
    const told: unknown[] = [];
    otherTab.onmessage = (event) => told.push((event as MessageEvent).data);
    const heard: unknown[] = [];
    const stop = queue.onReportSettled((id, outcome) => heard.push([id, outcome]));

    otherTab.postMessage({ clientReportId: "theirs", outcome: { kind: "sent", code: "FB-000001" } });
    await delivered();
    expect(heard).toEqual([["theirs", { kind: "sent", code: "FB-000001" }]]);

    await queue.submit(draft("ours"), { online: false, now: NOON });
    await queue.drainQueue(NOON);
    await delivered();
    expect(told).toEqual([{ clientReportId: "ours", outcome: { kind: "sent", code: "FB-7F2C9A" } }]);

    stop();
    otherTab.postMessage({ clientReportId: "late", outcome: { kind: "rejected" } });
    await delivered();
    expect(heard.map((entry) => (entry as unknown[])[0])).not.toContain("late");
    otherTab.close();
  });

  test("a waiting report that goes, or is refused, is announced to whoever is watching it", async () => {
    await queue.submit(draft("told-sent"), { online: false, now: NOON });
    await queue.submit(draft("told-refused"), { online: false, now: NOON });
    await queue.submit(draft("told-failed"), { online: false, now: NOON });
    mockAnswer = (id) => (id === "told-refused" ? { kind: "rejected" } : id === "told-failed" ? { kind: "failed" } : SENT());
    const heard: unknown[] = [];
    const stop = queue.onReportSettled((id, outcome) => heard.push([id, outcome]));
    await queue.drainQueue(NOON);
    stop();
    expect(heard).toEqual([
      ["told-sent", { kind: "sent", code: "FB-7F2C9A" }],
      ["told-refused", { kind: "rejected" }],
    ]);
  });

  test("online, it goes at once and nothing is left waiting", async () => {
    const outcome = await queue.submit(draft("a"), { online: true, now: NOON });
    expect(outcome).toEqual({ kind: "sent", code: "FB-7F2C9A" });
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["a"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("offline, it is kept and sent when the device is back", async () => {
    expect(await queue.submit(draft("b"), { online: false, now: NOON })).toEqual({ kind: "offline" });
    expect(mockSent).toHaveLength(0);
    expect(await queue.queuedCount()).toBe(1);

    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["b"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a failed send is not counted and not lost from the queue", async () => {
    await queue.enqueue(draft("c"));
    mockAnswer = () => ({ kind: "failed" });
    await queue.drainQueue(NOON);
    expect(await queue.queuedCount()).toBe(1);

    mockAnswer = SENT;
    await queue.drainQueue(NOON);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a report the server says is over the limit waits until the time it named", async () => {
    mockAnswer = () => ({ kind: "limited", retryAfterMs: 3 * 60 * 60 * 1000 });
    expect(await queue.submit(draft("r10"), { online: true, now: NOON })).toEqual({ kind: "limited" });
    expect(await queue.queuedCount()).toBe(1);

    // Before then it is not even tried.
    mockAnswer = SENT;
    await queue.drainQueue(NOON + 60_000);
    expect(mockSent).toHaveLength(0);

    await queue.drainQueue(NOON + 3 * 60 * 60 * 1000 + 1);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["r10"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("hitting the limit while emptying the queue holds that report and stops", async () => {
    await queue.enqueue(draft("g"));
    await queue.enqueue(draft("h"));
    mockAnswer = (id) => (id === "g" ? { kind: "limited", retryAfterMs: 60_000 } : SENT());
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([]);
    expect(await queue.queuedCount()).toBe(2);

    mockAnswer = SENT;
    await queue.drainQueue(NOON + 1_000);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["h"]);
    await queue.drainQueue(NOON + 61_000);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["h", "g"]);
  });

  test("a report the server will never take is not kept, and does not block the rest", async () => {
    await queue.enqueue(draft("bad"));
    await queue.enqueue(draft("good"));
    mockAnswer = (id) => (id === "bad" ? { kind: "rejected" } : SENT());
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["good"]);
    expect(await queue.queuedCount()).toBe(0);

    mockAnswer = () => ({ kind: "rejected" });
    expect(await queue.submit(draft("bad2"), { online: true, now: NOON })).toEqual({ kind: "rejected" });
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a failed send from the screen is saved at once, picture and all, and goes on the next run", async () => {
    const shot = { base64: model.bytesToBase64(new Uint8Array([4, 5, 6])), contentType: "image/jpeg" };
    mockAnswer = () => ({ kind: "failed" });
    expect(await queue.submit(draft("i", { screenshot: shot }), { online: true, now: NOON })).toEqual({ kind: "failed", saved: true });
    // Nobody pressed anything: this is what is left if the dialog is closed, or the tab is.
    expect(await queue.queuedCount()).toBe(1);

    mockAnswer = SENT;
    await queue.drainQueue(NOON);
    const report = mockSent[0] as { clientReportId: string; screenshot?: { data: Uint8Array } };
    expect(report.clientReportId).toBe("i");
    expect(Array.from(report.screenshot?.data ?? [])).toEqual([4, 5, 6]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a send whose answer was lost is retried under its own id, so it is filed once", async () => {
    // The server's rule (`reserveFeedback`): an id it has already taken is answered, not filed again.
    const filed = new Set<string>();
    let answerLost = true;
    mockAnswer = (id) => {
      filed.add(id);
      return answerLost ? { kind: "failed" } : SENT();
    };
    expect(await queue.submit(draft("j"), { online: true, now: NOON })).toEqual({ kind: "failed", saved: true });
    expect(await queue.submit(draft("j"), { online: true, now: NOON })).toEqual({ kind: "failed", saved: true });
    expect(await queue.queuedCount()).toBe(1);

    answerLost = false;
    await queue.drainQueue(NOON);
    await queue.drainQueue(NOON);
    expect([...filed]).toEqual(["j"]);
    expect(mockSent).toHaveLength(1);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("Try again that works leaves nothing waiting to go a second time", async () => {
    mockAnswer = () => ({ kind: "failed" });
    await queue.submit(draft("k"), { online: true, now: NOON });
    mockAnswer = SENT;
    expect((await queue.submit(draft("k"), { online: true, now: NOON })).kind).toBe("sent");
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["k"]);
  });

  test("a failed report the person deletes is never sent", async () => {
    mockAnswer = () => ({ kind: "failed" });
    await queue.submit(draft("l"), { online: true, now: NOON });
    await queue.discard("l");
    expect(await queue.queuedCount()).toBe(0);
    mockAnswer = SENT;
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([]);
  });

  test("a report deleted while an earlier one is being sent does not go after it", async () => {
    await queue.enqueue(draft("m"));
    await queue.enqueue(draft("n"));
    let deleted: Promise<void> | null = null;
    mockAnswer = () => {
      deleted ??= queue.discard("n");
      return SENT();
    };
    await queue.drainQueue(NOON);
    await deleted;
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["m"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("a report deleted while it is being sent does not come back when the server says wait", async () => {
    await queue.enqueue(draft("o"));
    let deleted: Promise<void> | null = null;
    mockAnswer = () => {
      deleted = queue.discard("o");
      return { kind: "limited", retryAfterMs: 60_000 };
    };
    await queue.drainQueue(NOON);
    await deleted;
    expect(await queue.queuedCount()).toBe(0);
  });

  test("two reports saved at the same moment are both kept", async () => {
    await Promise.all([queue.enqueue(draft("p")), queue.enqueue(draft("q"))]);
    expect(await queue.queuedCount()).toBe(2);
  });

  test("a report that keeps failing does not hold up the ones behind it", async () => {
    await queue.enqueue(draft("stuck"));
    await queue.enqueue(draft("fine"));
    mockAnswer = (id) => (id === "stuck" ? { kind: "failed" } : SENT());
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["fine"]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("a device with no room says the report was not saved", async () => {
    mockAnswer = () => ({ kind: "failed" });
    const full = jest.spyOn(storeModule.__store, "set").mockRejectedValue(new Error("quota"));
    try {
      expect(await queue.submit(draft("r"), { online: true, now: NOON })).toEqual({ kind: "failed", saved: false });
    } finally {
      full.mockRestore();
    }
  });

  test("a saved report waits for the account it was written in, then goes once", async () => {
    mockAnswer = () => ({ kind: "failed" });
    expect(await queue.submit(draft("s"), { online: true, now: NOON })).toEqual({ kind: "failed", saved: true });
    mockAnswer = SENT;

    mockAccount = "grace";
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([]);
    expect(await queue.queuedCount()).toBe(1);

    mockAccount = "ada";
    await queue.drainQueue(NOON);
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["s"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  test("one saved offline, and one over the limit, wait for their account too", async () => {
    await queue.submit(draft("t"), { online: false, now: NOON });
    mockAnswer = () => ({ kind: "limited", retryAfterMs: 1_000 });
    await queue.submit(draft("u"), { online: true, now: NOON });
    mockAnswer = SENT;

    mockAccount = "grace";
    await queue.drainQueue(NOON + 2_000);
    expect(mockSent).toEqual([]);
    expect(await queue.queuedCount()).toBe(2);
    mockAccount = "ada";
    await queue.drainQueue(NOON + 2_000);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["t", "u"]);
  });

  test("while the account is not known yet, a saved report is neither sent nor deleted", async () => {
    await queue.enqueue(draft("v"));
    mockAccount = null;
    await queue.drainQueue(NOON);
    expect(mockSent).toEqual([]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("the account is looked at again before each send in a run", async () => {
    await queue.enqueue(draft("w"));
    await queue.enqueue(draft("x"));
    mockAnswer = () => {
      mockAccount = null;
      return SENT();
    };
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["w"]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("a waiting report does not hold up one written in the account that is signed in", async () => {
    await queue.enqueue(draft("y"));
    await queue.enqueue(draft("z", { account: "grace" }));
    mockAccount = "grace";
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["z"]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("from the screen too, it goes only in its own account, and is saved otherwise", async () => {
    mockAccount = "grace";
    expect(await queue.submit(draft("aa"), { online: true, now: NOON })).toEqual({ kind: "failed", saved: true });
    expect(mockSent).toEqual([]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("a report saved before accounts were kept still goes", async () => {
    await queue.enqueue(draft("old", { account: undefined }));
    mockAccount = "grace";
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["old"]);
    expect(await queue.queuedCount()).toBe(0);
  });

  // What main does with every report: a report nobody can be named for is
  // still the person's words, so it is sent, or saved until it can be.
  describe("a new report whose account is not known", () => {
    const unknown = (id: string) => draft(id, { account: undefined });

    beforeEach(() => {
      mockAccount = null;
    });

    test("is sent, naming no account for the server to check", async () => {
      expect(await queue.submit(unknown("bb"), { online: true, now: NOON })).toEqual({ kind: "sent", code: "FB-7F2C9A" });
      expect(mockSent).toEqual([expect.objectContaining({ clientReportId: "bb", authorAccountId: undefined })]);
      expect(await queue.queuedCount()).toBe(0);
    });

    test.each<[string, boolean, MockResult, object]>([
      ["offline", false, SENT(), { kind: "offline" }],
      ["after a failed send", true, { kind: "failed" }, { kind: "failed", saved: true }],
      ["over the day's limit", true, { kind: "limited", retryAfterMs: 1000 }, { kind: "limited" }],
    ])("is saved %s, and goes later", async (_when, online, answer, outcome) => {
      mockAnswer = () => answer;
      expect(await queue.submit(unknown("bb"), { online, now: NOON })).toEqual(outcome);
      expect(await queue.queuedCount()).toBe(1);
      mockAnswer = SENT;
      mockAccount = "ada";
      await queue.drainQueue(NOON + 2000);
      expect(mockSent.map((r) => r.clientReportId)).toEqual(["bb"]);
      expect(await queue.queuedCount()).toBe(0);
    });

    test("is saved for its writer where one is known, under the account a join left", async () => {
      accounts.accountJoined("old", "grace");
      await queue.submit(draft("cc", { account: undefined, writerId: "old" }), { online: false, now: NOON });
      mockAccount = "ada";
      await queue.drainQueue(NOON);
      expect(mockSent).toEqual([]);
      mockAccount = "grace";
      await queue.drainQueue(NOON);
      expect(mockSent).toEqual([expect.objectContaining({ clientReportId: "cc", authorAccountId: "grace" })]);
    });
  });

  test("the old per-device count is removed", async () => {
    await storeModule.__store.set("context.feedback.sent.v1", JSON.stringify({ day: "2026-09-29", count: 10 }));
    await queue.drainQueue(NOON);
    expect(await storeModule.__store.get("context.feedback.sent.v1")).toBeNull();
  });

  test("the queued screenshot travels as the same bytes, and the log as the same text", async () => {
    const shot = { base64: model.bytesToBase64(new Uint8Array([9, 8, 7])), contentType: "image/jpeg" };
    await queue.submit(draft("d", { screenshot: shot, activity: "12:00  opened  /console/:context" }), {
      online: false,
      now: NOON,
    });
    await queue.drainQueue(NOON);
    const report = mockSent[0] as { activity?: string; screenshot?: { data: Uint8Array } };
    expect(report.activity).toBe("12:00  opened  /console/:context");
    expect(Array.from(report.screenshot?.data ?? [])).toEqual([9, 8, 7]);
  });

  test("deleting a waiting report removes it and only it", async () => {
    await queue.enqueue(draft("e"));
    await queue.enqueue(draft("f"));
    await queue.discard("e");
    await queue.drainQueue(NOON);
    expect(mockSent.map((r) => r.clientReportId)).toEqual(["f"]);
  });
});
