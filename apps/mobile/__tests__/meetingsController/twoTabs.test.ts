import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { releaseRecordingLease } from "../../features/meetings/recordingLease";
import { harness, memoryStore, settle } from "./fixtures";

/**
 * TWO TABS OF ONE BROWSER, ONE MEETING.
 *
 * Every tab of context.lc shares one `localStorage`, so a tab opened while
 * another is recording reads that meeting back as `recording`. Before
 * `recordingLease.ts`, its controller took that as a recording whose process
 * had died and ended it: on 2026-11-30 that filed a 39-minute meeting as its
 * first two minutes, while the recording tab went on for thirty-seven more.
 *
 * Two controllers over one store are two tabs. The Web Locks API is one per
 * browser, so the fake below is shared by both, the way the real one is.
 *
 * ## Sabotage record
 *
 *   `recoverInterruptedRecordings` ignoring the leased set       1 of 3 fail
 *   `start` not taking the lease                                2 of 3 fail
 */

type Held = { name: string; release: () => void };

function fakeLocks() {
  const held: Held[] = [];
  return {
    held,
    request(name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) {
      if (held.some((lock) => lock.name === name)) return Promise.resolve(callback(null));
      const entry: Held = { name, release: () => {} };
      held.push(entry);
      return callback({ name }).finally(() => {
        held.splice(held.indexOf(entry), 1);
      });
    },
    query: async () => ({ held: held.map(({ name }) => ({ name })) }),
  };
}

const originalNavigator = (globalThis as { navigator?: unknown }).navigator;

beforeEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    value: { locks: fakeLocks() },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    value: originalNavigator,
    configurable: true,
    writable: true,
  });
});

describe("a second tab of the same browser", () => {
  test("does not end a meeting another tab is still recording", async () => {
    const store = memoryStore();
    const first = await harness({ store });
    const id = await first.controller.start({ title: "Untitled meeting" });
    first.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    first.clock.advance(2 * 60_000);
    await settle();

    const second = await harness({ store, startAt: first.clock.now() });
    const seen = second.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(seen.session.state).toBe("recording");
    expect(seen.interrupted).toBeUndefined();

    await second.controller.sync();
    await settle();
    expect(second.gateway.notesWritten()).toBe(0);

    // The recording tab ends it, and files all of it.
    first.recorder.emit(fakeSegment("seg-2", 30 * 60_000, "ship it on Monday"));
    first.clock.advance(37 * 60_000);
    await first.controller.end();
    await first.controller.sync();
    await settle();
    const finished = first.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(finished.session.state).toBe("complete");
    expect(finished.session.transcript).toHaveLength(2);
  });

  test("still recovers a meeting whose tab is gone", async () => {
    const store = memoryStore();
    const first = await harness({ store });
    const id = await first.controller.start({ title: "Untitled meeting" });
    first.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    first.clock.advance(5 * 60_000);
    await settle();

    // The tab closed or crashed: the browser lets its lock go.
    releaseRecordingLease(id);
    await settle();

    const second = await harness({ store, startAt: first.clock.now() });
    const restored = second.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(restored.session.state).toBe("finalizing");
    expect(restored.interrupted).toBe(true);
  });

  test("the lease goes when the meeting ends", async () => {
    const first = await harness();
    await first.controller.start({ title: "Untitled meeting" });
    const locks = (globalThis as unknown as { navigator: { locks: ReturnType<typeof fakeLocks> } }).navigator.locks;
    expect(locks.held).toHaveLength(1);
    await first.controller.end();
    await settle();
    expect(locks.held).toHaveLength(0);
  });
});
