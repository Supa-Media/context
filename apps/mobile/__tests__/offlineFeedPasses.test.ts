/**
 * A moved head syncs its own context, at most once every five minutes, and the last
 * move is never dropped.
 *
 * Before this, every move started a pass over every context at once. On
 * 2026-12-23 the busiest connections listed @supa's whole tree again about
 * every six seconds. Running every context fails "only the context whose head
 * moved"; running at once fails "a second move waits for the floor"; dropping
 * a move inside the floor fails "the last move runs when the floor ends".
 */
import { describe, expect, test } from "@jest/globals";
import { FEED_PASS_FLOOR_MS, UNANSWERED_RETRY_MS, feedPasses } from "../features/offline/feedPasses";
import { TREE_SIGNAL_FLOOR_MS } from "../features/offline/useMirrorSync";

function harness(floorMs = FEED_PASS_FLOOR_MS) {
  let now = 1_000_000;
  const runs: string[][] = [];
  let timer: { fn: () => void; at: number } | null = null;
  const passes = feedPasses({
    now: () => now,
    floorMs,
    run: (workspaceIds) => runs.push([...workspaceIds].sort()),
    schedule: (fn, ms) => (timer = { fn, at: now + ms }),
    cancel: () => (timer = null),
  });
  return {
    passes,
    runs,
    /** Move the clock on, firing the timer when its time comes. */
    advance(ms: number) {
      const end = now + ms;
      while (timer !== null && timer.at <= end) {
        const due = timer;
        timer = null;
        now = due.at;
        due.fn();
      }
      now = end;
    },
    waiting: () => timer !== null,
  };
}

const feed = (heads: Record<string, string>) => new Map(Object.entries(heads));

describe("passes started by the feed", () => {
  test("only the context whose head moved", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1", b: "1" }));
    expect(h.runs).toEqual([["a", "b"]]);
    h.advance(FEED_PASS_FLOOR_MS);
    h.passes.heads(feed({ a: "1", b: "2" }));
    expect(h.runs).toEqual([["a", "b"], ["b"]]);
  });

  // Sabotage: drop `due.add` in `unanswered` → never asked again; drop its `startedAt.set` → asked again at once.
  test("an ask the object did not answer is made again a minute later, with no new move, whatever the floor", () => {
    const h = harness(5 * UNANSWERED_RETRY_MS);
    h.passes.heads(feed({ a: "1" }));
    h.advance(6 * UNANSWERED_RETRY_MS);
    h.passes.unanswered("a");
    expect(h.runs).toEqual([["a"]]);
    h.advance(UNANSWERED_RETRY_MS - 1);
    expect(h.runs).toEqual([["a"]]);
    h.advance(1);
    expect(h.runs).toEqual([["a"], ["a"]]);
    expect(h.waiting()).toBe(false);
    h.passes.unanswered("a");
    h.passes.stop();
    h.advance(10 * UNANSWERED_RETRY_MS);
    expect(h.runs).toHaveLength(2);
  });

  test("a second move waits for the floor, and the last move runs when the floor ends", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1" }));
    h.advance(5_000);
    h.passes.heads(feed({ a: "2" }));
    h.advance(5_000);
    h.passes.heads(feed({ a: "3" }));
    expect(h.runs).toEqual([["a"]]);
    h.advance(FEED_PASS_FLOOR_MS - 10_000 - 1);
    expect(h.runs).toEqual([["a"]]);
    h.advance(1);
    expect(h.runs).toEqual([["a"], ["a"]]);
    expect(h.waiting()).toBe(false);
  });

  test("an app waits as long as a browser tab does: five minutes", () => {
    expect(FEED_PASS_FLOOR_MS).toBe(5 * 60_000);
    expect(FEED_PASS_FLOOR_MS).toBe(TREE_SIGNAL_FLOOR_MS);
  });

  test("the tree signal waits for the same floor, and shares the head's pass", () => {
    const h = harness();
    h.passes.passed(["a"]);
    h.advance(5_000);
    h.passes.moved("a");
    h.passes.heads(feed({ a: "1" }));
    h.passes.moved("a");
    expect(h.runs).toEqual([]);
    h.advance(FEED_PASS_FLOOR_MS - 5_000 - 1);
    expect(h.runs).toEqual([]);
    h.advance(1);
    expect(h.runs).toEqual([["a"]]);
    expect(h.waiting()).toBe(false);
  });

  test("a busy context does not hold a quiet one back", () => {
    const h = harness();
    h.passes.heads(feed({ busy: "1", quiet: "1" }));
    h.advance(FEED_PASS_FLOOR_MS);
    h.passes.heads(feed({ busy: "2", quiet: "1" }));
    h.advance(10_000);
    h.passes.heads(feed({ busy: "3", quiet: "2" }));
    expect(h.runs).toEqual([["busy", "quiet"], ["busy"], ["quiet"]]);
    h.advance(FEED_PASS_FLOOR_MS);
    expect(h.runs[3]).toEqual(["busy"]);
  });

  test("the same heads again start nothing", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1" }));
    h.advance(FEED_PASS_FLOOR_MS * 2);
    h.passes.heads(feed({ a: "1" }));
    expect(h.runs).toEqual([["a"]]);
  });

  test("a pass of every context covers a move before it and restarts the floor", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1" }));
    h.advance(5_000);
    h.passes.heads(feed({ a: "2" }));
    h.passes.passed(["a"]);
    h.advance(FEED_PASS_FLOOR_MS);
    expect(h.runs).toEqual([["a"]]);
    h.passes.heads(feed({ a: "3" }));
    expect(h.runs).toEqual([["a"], ["a"]]);
  });

  test("a context that left the feed is forgotten, and its head is new when it returns", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1" }));
    h.advance(5_000);
    h.passes.heads(feed({ a: "2" }));
    h.passes.heads(feed({}));
    h.advance(FEED_PASS_FLOOR_MS);
    expect(h.runs).toEqual([["a"]]);
    h.passes.heads(feed({ a: "2" }));
    expect(h.runs).toEqual([["a"], ["a"]]);
  });

  test("stopping drops what was scheduled", () => {
    const h = harness();
    h.passes.heads(feed({ a: "1" }));
    h.advance(1_000);
    h.passes.heads(feed({ a: "2" }));
    h.passes.stop();
    h.advance(FEED_PASS_FLOOR_MS);
    expect(h.runs).toEqual([["a"]]);
  });
});
