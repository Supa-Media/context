/**
 * The queue's rules for a link's new note (SUPA-416): what it does when a send answers that the note was already made,
 * how long an untouched press is kept, and what a rename or delete on the device does to it.
 */
import { describe, expect, test } from "@jest/globals";
import { answerLinked, emptyOutbox, linkedSlot, enqueue, find, forceMine, opsOf, queueMove, queueRemoval, type Outbox } from "../features/offline/outbox";
import { classifyWriteFailure, drainOutbox, MAX_ATTEMPTS, type DrainDeps, type WriteOutcome } from "../features/offline/sync";
import { linkedSeed, LINKED_UNTOUCHED_MS, savedAsBefore } from "../features/offline/linkedCreate";
import { reconcile } from "../features/offline/offlineNotes/reconcile";

const PATH = "study/Romans 8.md";
const SEED = linkedSeed(PATH);
const PRESS = 1_000_000;

const queued = (text = SEED) => enqueue(emptyOutbox("w1"), { path: PATH, text, baseEtag: null, pressedAt: PRESS, now: PRESS });
const renamed = (outbox: Outbox) => queueMove(outbox, { id: "op", path: PATH, to: "study/Romans.md", etag: null, now: PRESS + 1, coalesce: true })!;
const deleted = (outbox: Outbox) => queueRemoval(outbox, { id: "op", kind: "trash", path: PATH, etag: null, now: PRESS + 1, coalesce: true })!.outbox;

function run(outbox: Outbox, outcome: WriteOutcome, deps: Partial<DrainDeps> = {}) {
  const sent: { pressedAt?: number }[] = [];
  const ops: (string | null)[] = [];
  return drainOutbox(outbox, {
    write: async (write) => (sent.push(write), outcome),
    op: async (op) => (ops.push(op.baseEtag), { kind: "done" }),
    now: () => PRESS + 10,
    ...deps,
  }).then((result) => ({ ...result, sends: sent, opVersions: ops }));
}

describe("a repeated press", () => {
  test("of an untouched note leaves the queue, and the finished drain takes it out of the live queue", async () => {
    const before = queued();
    const { outbox, report } = await run(before, { kind: "repeated" }, { read: async () => ({ text: SEED, etag: "e1" }) });
    expect(outbox.writes).toEqual([]);
    expect(reconcile(before, outbox, report).writes).toEqual([]);
  });

  test.each([
    ["rename", renamed],
    ["delete", deleted],
  ])("sends the %s waiting behind it at the version just read", async (_, act) => {
    const { opVersions, outbox } = await run(act(queued()), { kind: "repeated" }, { read: async () => ({ text: SEED, etag: "e1" }) });
    expect(opVersions).toEqual(["e1"]);
    expect([outbox.writes, opsOf(outbox)]).toEqual([[], []]);
  });

  test.each([
    ["the note has left its name", null],
    ["another text is there now", { text: "# other\n", etag: "e9" }],
  ])("drops it quietly when %s", async (_, there) => {
    const before = deleted(queued());
    const { opVersions, outbox, report } = await run(before, { kind: "repeated" }, { read: async () => there });
    expect(opVersions).toEqual([]);
    expect([outbox.writes, opsOf(outbox)]).toEqual([[], []]);
    expect(opsOf(reconcile(before, outbox, report))).toEqual([]);
  });

  test("waits, with everything kept, while the note cannot be read", async () => {
    const { outbox, opVersions } = await run(renamed(queued()), { kind: "repeated" }, { read: async () => Promise.reject(new Error("offline")) });
    expect(find(outbox, PATH)?.state).toBe("pending");
    expect(opsOf(outbox)).toHaveLength(1);
    expect(opVersions).toEqual([]);
  });

  test("keeps typed words as a conflict", async () => {
    const { outbox } = await run(queued(`${SEED}mine\n`), { kind: "repeated" }, { read: async () => ({ text: SEED, etag: "e1" }) });
    expect(find(outbox, PATH)).toMatchObject({ state: "conflicted", text: `${SEED}mine\n`, conflict: { currentEtag: "e1" } });
    // Keep mine over the note that is there is an ordinary save over its version.
    const kept = find(forceMine(outbox, PATH, PRESS + 99), PATH)!;
    expect([kept.baseEtag, kept.pressedAt]).toEqual(["e1", undefined]);
  });

  // Two passes can send one press at once; the second is told "repeat" about words the first has just saved.
  test("of typed words that are already what the note says is nothing to ask the person about", async () => {
    const typed = `${SEED}mine\n`;
    const { outbox, report, opVersions } = await run(renamed(queued(typed)), { kind: "repeated" }, { read: async () => ({ text: typed, etag: "e2" }) });
    expect([outbox.writes, opsOf(outbox), report.conflicted]).toEqual([[], [], []]);
    expect(opVersions).toEqual(["e2"]);
  });

  test("Keep mine after the first note was deleted is a new note, with a new press", async () => {
    const { outbox } = await run(queued(`${SEED}mine\n`), { kind: "repeated" }, { read: async () => null });
    const kept = find(forceMine(outbox, PATH, PRESS + 99), PATH)!;
    expect([kept.state, kept.baseEtag, kept.pressedAt]).toEqual(["pending", null, PRESS + 99]);
  });
});

describe("how long a press is sent", () => {
  const old = () => PRESS + LINKED_UNTOUCHED_MS;

  test("an untouched one that has waited 29 days is not sent, and takes its delete with it", async () => {
    const { sends, outbox, opVersions } = await run(deleted(queued()), { kind: "repeated" }, { now: old });
    expect(sends).toEqual([]);
    expect(opVersions).toEqual([]);
    expect([outbox.writes, opsOf(outbox)]).toEqual([[], []]);
  });

  test("a moment younger is sent with its press", async () => {
    const { sends } = await run(queued(), { kind: "written", etag: "e", conflictCheck: "conditional" }, { now: () => old() - 1 });
    expect(sends.map((write) => write.pressedAt)).toEqual([PRESS]);
  });

  test("typed words are never dropped: they go as an ordinary offline note", async () => {
    const { sends } = await run(queued(`${SEED}mine\n`), { kind: "written", etag: "e", conflictCheck: "conditional" }, { now: old });
    expect(sends).toHaveLength(1);
    expect(sends[0]!.pressedAt).toBeUndefined();
  });

  test("a press the server cannot settle is never given up on, and holds nothing behind it back", async () => {
    let outbox = enqueue(queued(), { path: "study/other.md", text: "x", baseEtag: "e0", now: PRESS + 5 });
    for (let n = 0; n <= MAX_ATTEMPTS; n += 1) {
      const sent: string[] = [];
      ({ outbox } = await drainOutbox(outbox, {
        write: async (write) => (sent.push(write.path), write.pressedAt === undefined ? { kind: "conflict", message: "" } : { kind: "later", message: "not yet" }),
        now: () => PRESS + 10,
      }));
      if (n === 0) expect(sent).toEqual([PATH, "study/other.md"]);
    }
    expect(find(outbox, PATH)).toMatchObject({ state: "pending", pressedAt: PRESS });
  });
});

describe("renaming or deleting on the device", () => {
  test("goes behind a link's save, never into it", () => {
    for (const outbox of [renamed(queued()), deleted(queued())]) {
      expect(find(outbox, PATH)).toMatchObject({ pressedAt: PRESS, baseEtag: null });
      expect(opsOf(outbox)).toMatchObject([{ path: PATH, baseEtag: null }]);
    }
  });
});

test("the server's two answers about a press are not ordinary failures", () => {
  expect(classifyWriteFailure({ code: "LINKED_REPEAT", message: "m" })).toEqual({ kind: "repeated" });
  expect(classifyWriteFailure({ code: "LINKED_RETRY", message: "m" })).toEqual({ kind: "later", message: "m" });
});

describe("the page's own send answering", () => {
  test("lands the press and hands a waiting rename the version it was made at", () => {
    const after = answerLinked(renamed(queued()), PRESS, { etag: "e1" });
    expect(after.writes).toEqual([]);
    expect(opsOf(after)).toMatchObject([{ baseEtag: "e1" }]);
  });

  test("never lets go of words typed into the entry meanwhile", () => {
    const typed = queued(`${SEED}mine\n`);
    expect(find(answerLinked(typed, PRESS, null), PATH)?.text).toBe(`${SEED}mine\n`);
    expect(find(answerLinked(typed, PRESS, { etag: "e1" }), PATH)).toMatchObject({ baseEtag: "e1", text: `${SEED}mine\n` });
  });

  test("a press is never kept over words already waiting under that name", () => {
    expect(linkedSlot(emptyOutbox("w1"), PATH)).toEqual({ free: true });
    expect(linkedSlot(queued(), PATH)).toEqual({ free: true, pressedAt: PRESS });
    expect(linkedSlot(queued(`${SEED}mine\n`), PATH)).toEqual({ free: false });
    expect(linkedSlot(enqueue(emptyOutbox("w1"), { path: PATH, text: "other", baseEtag: null, now: 1 }), PATH)).toEqual({ free: false });
  });
});

test("a press in Tex's folder, or a group's, is not queued as a once-only create", () => {
  expect(savedAsBefore({}, "tex")).toBe(true);
  expect(savedAsBefore({}, "Tex/plans")).toBe(true);
  expect(savedAsBefore({}, "texts")).toBe(false);
  expect(savedAsBefore({ study: { folderDefault: "@leaders" } }, "study/week 1")).toBe(true);
  expect(savedAsBefore({ study: { folderDefault: "team" } }, "study/week 1")).toBe(false);
});
