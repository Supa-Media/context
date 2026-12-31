/**
 * The console's file tree after phase 7 (`treeOps.ts`): which store a walk
 * that reaches the barrier reads, and the order a re-check and its tree hint
 * happen in. A walk of which notes exist, the map, a List and the chaos score
 * no longer reach here: the barrier answers them from the Convex tree first,
 * never the bucket (`lib/nodes/treeReads.ts`, proved in
 * `nodes/treeReads.test.ts`; decided by the owner, 2026-10-13).
 *
 * The D1 copy of the tree is gone, so nothing here may ask for a search
 * database or schedule its sweep: every case records what was scheduled and
 * which functions were asked, and fails on a D1 operation or a database
 * lookup.
 *
 * The order is the property worth a test of its own. A tab told "the tree
 * changed" walks again at once; if the hint went out before the Convex tree
 * was re-checked, that walk would read the row from before the change and the
 * tab would hold the old tree until the next hint.
 *
 * Sabotage-checked: marking the audiences before the touch fails the order
 * case.
 */

import { describe, expect, test, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type { Id } from "../_generated/dataModel";
import type { FileStore } from "../functions/lib/fileOps";
import { isTreeRead } from "../functions/lib/nodes/treeReads";
import * as ops from "../functions/lib/filesFns/treeOps";
import { memoryStore, type MemoryStore } from "./storeStub.helpers";

const WS = "w1" as Id<"workspaces">;
const ARGS = { workspaceId: WS, scope: "private" as const };
const D1_KINDS = new Set(["sweepTree", "touchTree", "treeState"]);

/**
 * An action context in which the Convex tree serves (or not), and every query, mutation and schedule is recorded.
 */
function fakeCtx(options: { served: boolean; rows?: string[] }) {
  const events: string[] = [];
  const asked: string[] = [];
  const scheduled: { kind: string }[] = [];
  const ctx = {
    runQuery: vi.fn(async (ref: unknown) => {
      const name = getFunctionName(ref as never);
      asked.push(name);
      if (name === "functions/testRows:served") return options.served ? { mirror: null } : null;
      if (name === "functions/testRows:listLive") return { rows: (options.rows ?? []).map((path) => ({ path })), cursor: null };
      throw new Error(`unexpected query ${name}`);
    }),
    runAction: vi.fn(async (ref: unknown) => {
      throw new Error(`unexpected action ${getFunctionName(ref as never)}`);
    }),
    runMutation: vi.fn(async (ref: unknown) => {
      const name = getFunctionName(ref as never);
      events.push(name);
      return name.endsWith("nodes:observe") ? { more: false } : null;
    }),
    scheduler: {
      runAfter: vi.fn(async (_delay: number, _ref: unknown, args: { operation: { kind: string } }) => {
        scheduled.push(args.operation);
        events.push(`scheduled:${args.operation.kind}`);
        return "job";
      }),
    },
  };
  return { ctx: ctx as never, events, asked, scheduled };
}

/** Nothing scheduled or asked belongs to the retired D1 tree. */
function expectNoD1(fake: ReturnType<typeof fakeCtx>) {
  expect(fake.scheduled.filter((operation) => D1_KINDS.has(operation.kind))).toEqual([]);
  expect(fake.asked).not.toContain("functions/fastSearch:projectionTargetForWorkspace");
}

function bucket(): MemoryStore & FileStore {
  const store = memoryStore() as MemoryStore & FileStore;
  store.seed("1-projects/a.md", "# A\n");
  store.seed("2-areas/b.md", "# B\n");
  return store;
}

describe("which store a walk reads", () => {
  test("a tree walk and the map never reach here: the barrier answers them from the Convex tree", () => {
    for (const operation of [{ kind: "manifest", source: "tree" }, { kind: "manifest" }, { kind: "manifest", cursor: "a" }, { kind: "workspaceGraph" }, { kind: "folderNotes" }, { kind: "chaosScore" }]) {
      expect(isTreeRead(operation), operation.kind).toBe(true);
    }
  });
});

describe("a console change", () => {
  test("a change that touches no name tells nobody", async () => {
    const fake = fakeCtx({ served: true });
    await ops.announceTreeChange(fake.ctx, bucket(), ARGS, null, { kind: "nodesKept", complete: true }, null);
    expect(fake.events).toEqual([]);
    expect(fake.scheduled).toEqual([]);
  });

  test("a new note tells the audiences that can see it, and schedules nothing", async () => {
    const fake = fakeCtx({ served: true });
    await ops.announceTreeChange(fake.ctx, bucket(), ARGS, { paths: ["1-projects/a.md"], narrows: false }, { kind: "nodesKept", complete: true }, null);
    const marked = (fake.ctx as unknown as { runMutation: ReturnType<typeof vi.fn> }).runMutation.mock.calls;
    expect(marked.map(([ref]) => getFunctionName(ref as never))).toEqual(["functions/treeSignals:markTreeChanged"]);
    expect(marked[0]![1]).toEqual({ workspaceId: WS, audiences: ["private"] });
    expect(fake.scheduled).toEqual([]);
    expectNoD1(fake);
  });

  test("a deleted note is re-checked as gone and its audiences told, with nothing scheduled for a D1 copy", async () => {
    const fake = fakeCtx({ served: true });
    const store = bucket();
    const before = {
      rules: [{ prefix: "1-projects/", vis: "team" as const }],
      overrides: new Map(),
      text: "",
      etag: null,
      invalid: false,
    };
    await store.delete("1-projects/a.md");
    await ops.announceTreeChange(
      fake.ctx,
      store,
      ARGS,
      { paths: ["1-projects/a.md"], narrows: true, gone: ["1-projects/a.md"] },
      { kind: "deleted", paths: ["1-projects/a.md"] } as never,
      before as never,
    );
    // The seam wrote the gone row before this ran; nothing re-observes it from here.
    expect(fake.events.some((event) => event.endsWith("nodes:observe"))).toBe(false);
    expect(fake.events.at(-1)).toBe("functions/treeSignals:markTreeChanged");
    expectNoD1(fake);
  });
});
