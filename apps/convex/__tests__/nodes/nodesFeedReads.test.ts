/**
 * `nodesFeed.changes` reads each thing once per call (`lib/nodes/feedChanges.ts`) and answers exactly as it did
 * when it read the access rows twice, the `nodeTrees` row once per path, and the moves still moving twice.
 *
 * `previousChanges` below is the catch-up as it stood before (main at 15e4af11a), kept verbatim apart from taking
 * its access already resolved, so every case compares the two answers whole, field by field.
 *
 * Sabotage (each run once, each failed the equivalence cases):
 *  - hand `readerView` in `catchUpFor` the member audience whatever the names say: the pin-reader case fails;
 *  - pass `[]` as the moves still moving to `readerView`: the pending-move case fails;
 *  - read `folderMoves` as `0` in `feedPrivacy`: the folder-moved case fails.
 */

import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { clearanceOf } from "../../functions/lib/clearance";
import { resolveFileAccess } from "../../functions/lib/filesFns/access";
import type { TreeChangesResult } from "../../functions/lib/filesFns/operationTypes";
import { accessVersionOf } from "../../functions/lib/nodes/accessRows";
import { catchUpFor, type CatchUpArgs } from "../../functions/lib/nodes/feedChanges";
import { treeServesNow } from "../../functions/lib/nodes/listing";
import {
  NODE_LOG_PAGE,
  feedToken,
  judgeRows,
  logReachesBack,
  movesMark,
  seqAt,
  settleFolders,
  underPendingMove,
  type CurrentFile,
  type FeedMove,
} from "../../functions/lib/nodes/log";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { readerMirror, rulesForReaders } from "../../functions/lib/nodes/readerRules";
import { movingRowMoves } from "../../functions/lib/nodes/rowMoveChunks";
import { setAccessRow } from "../../functions/lib/nodes/setAccess";
import type { PrivacyMirror } from "../../functions/lib/nodes/table";
import { READS_AS_GUEST_NAME, audienceOfNames } from "../../functions/lib/pinnedReaders";
import type { Scope } from "../../functions/lib/privacy";
import { applyTreeObservation, seedTreeRows } from "../fixtures.helpers";
import { translateMirror } from "../seededRules.helpers";

type T = ReturnType<typeof convexTest>;
type Access = { scope: Scope; grantedNames: string[] };

/* ----------------------- the catch-up before this change, verbatim ----------------------- */

async function previousFeedMoves(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<FeedMove[]> {
  return (await movingRowMoves(ctx.db, workspaceId)).map((row) => ({ id: row._id, from: row.from, to: row.to }));
}

async function previousFeedPrivacy(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  mirror: PrivacyMirror | null,
  moves: FeedMove[],
): Promise<string | null> {
  const tree = await ctx.db
    .query("nodeTrees")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const folders = tree?.folderMoves ?? 0;
  const marks = [movesMark(moves), folders === 0 ? "" : `f${folders}`].filter((mark) => mark !== "").join(".");
  return feedToken(mirror, marks, await accessVersionOf(ctx, workspaceId));
}

async function previousChanges(ctx: QueryCtx, args: CatchUpArgs, access: Access): Promise<TreeChangesResult | null> {
  const { scope, grantedNames } = access;
  if (!(await treeServesNow(ctx.db, args.workspaceId))) return null;
  const audience = audienceOfNames(grantedNames);
  const mirror = await readerMirror(ctx, args.workspaceId, audience);
  const moves = await previousFeedMoves(ctx, args.workspaceId);
  const privacy = await previousFeedPrivacy(ctx, args.workspaceId, mirror, moves);
  const manifestUsable = mirror !== null && mirror.etag !== undefined && !mirror.invalid;
  const full: TreeChangesResult = {
    kind: "treeChanges",
    full: true,
    entries: [],
    folders: [],
    gone: [],
    goneFolders: [],
    since: args.since,
    after: "",
    more: false,
    privacy,
    manifestUsable,
  };
  if (privacy === null || args.privacy !== privacy || !logReachesBack(args.since, args.now)) return full;

  const limit = Math.max(1, Math.min(Math.floor(args.limit ?? NODE_LOG_PAGE), NODE_LOG_PAGE));
  const rows = await ctx.db
    .query("nodeLog")
    .withIndex("by_workspace_seq", (q) => q.eq("workspaceId", args.workspaceId).gt("seq", args.since))
    .take(limit);
  const current = new Map<string, CurrentFile | null>();
  const skip = (path: string) => underPendingMove(path, moves);
  for (const row of rows) {
    if (row.gone || current.has(row.path) || skip(row.path)) continue;
    const node = await nodeAt(ctx.db, args.workspaceId, row.path);
    current.set(
      row.path,
      node === null || node.kind !== "file" || node.goneAt !== undefined
        ? null
        : { etag: node.etag, size: node.size, uploaded: node.uploaded },
    );
  }
  const clearance = clearanceOf(scope, grantedNames);
  const rules = await rulesForReaders(ctx, args.workspaceId, audience);
  const page = judgeRows({
    rows,
    current,
    clearance,
    rules,
    since: args.since,
    now: args.now,
    reachedHead: rows.length < limit,
    skip,
  });
  if (page.since === null) return full;
  const live = new Set<string>();
  for (const folder of page.unsettled) {
    const node = await nodeAt(ctx.db, args.workspaceId, folder);
    if (node !== null && node.kind === "folder" && node.goneAt === undefined) live.add(folder);
  }
  const settled = settleFolders(page, live, clearance, rules);
  return {
    kind: "treeChanges",
    full: false,
    entries: page.entries,
    folders: settled.folders,
    gone: page.gone,
    goneFolders: settled.goneFolders,
    since: page.since,
    after: "",
    more: page.more,
    privacy,
    manifestUsable,
  };
}

/* ------------------------------------ the read counter ------------------------------------ */

interface Reads {
  /** Database calls that read: each `unique`/`first`/`take`/`collect`/`paginate`, iteration and `get`. */
  calls: Record<string, number>;
  /** Documents those calls returned. */
  docs: Record<string, number>;
  /** Their size as JSON: a stand-in for the bytes Convex bills a read by. */
  bytes: number;
}

const WRITES = new Set(["insert", "patch", "replace", "delete"]);

/**
 * `ctx.db` as a query sees it: no write methods (so `accessStateOf` caches as it does in a query), every read
 * counted by table.
 */
function countingReader(db: MutationCtx["db"]): { db: QueryCtx["db"]; reads: Reads } {
  const reads: Reads = { calls: {}, docs: {}, bytes: 0 };
  const note = (table: string, docs: number, got: unknown) => {
    reads.calls[table] = (reads.calls[table] ?? 0) + 1;
    reads.docs[table] = (reads.docs[table] ?? 0) + docs;
    reads.bytes += got === null || got === undefined ? 0 : JSON.stringify(got).length;
  };
  const wrap = (table: string, target: object): object =>
    new Proxy(target, {
      get(inner, key) {
        const value = Reflect.get(inner, key);
        if (key === Symbol.asyncIterator) {
          return () => {
            const it = (value as () => AsyncIterator<unknown>).call(inner);
            reads.calls[table] = (reads.calls[table] ?? 0) + 1;
            return {
              next: async () => {
                const step = await it.next();
                if (!step.done) {
                  reads.docs[table] = (reads.docs[table] ?? 0) + 1;
                  reads.bytes += JSON.stringify(step.value).length;
                }
                return step;
              },
              return: async () => (it.return ? await it.return() : { done: true, value: undefined }),
            };
          };
        }
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(inner, args);
          if (out instanceof Promise) {
            return out.then((got: unknown) => {
              const n = Array.isArray(got) ? got.length : got !== null && typeof got === "object" && "page" in got ? (got.page as unknown[]).length : got === null ? 0 : 1;
              note(table, n, got);
              return got;
            });
          }
          return out !== null && typeof out === "object" ? wrap(table, out) : out;
        };
      },
    });
  const reader = new Proxy(db, {
    has(target, key) {
      return WRITES.has(String(key)) ? false : Reflect.has(target, key);
    },
    get(target, key) {
      if (WRITES.has(String(key))) return undefined;
      if (key === "query") return (table: string) => wrap(table, target.query(table as never));
      if (key === "get") {
        return async (...args: unknown[]) => {
          const got = await (target.get as (...a: unknown[]) => Promise<unknown>)(...args);
          note("get", got === null ? 0 : 1, got);
          return got;
        };
      }
      return Reflect.get(target, key);
    },
  });
  return { db: reader as unknown as QueryCtx["db"], reads };
}

const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

/* ------------------------------------------ world ------------------------------------------ */

const RULES = {
  invalid: false,
  folders: [
    { prefix: "1-projects", visibility: "team" },
    { prefix: "1-projects/secret", visibility: "private" },
    { prefix: "3-moving", visibility: "team" },
  ],
  notes: [{ path: "2-areas/shared.md", visibility: "team" }],
};

const FILES = [
  "1-projects/plan.md",
  "1-projects/later.md",
  "1-projects/secret/codes.md",
  "2-areas/mine.md",
  "2-areas/shared.md",
  "2-areas/granted.md",
  "3-moving/a.md",
  "3-moving/b.md",
];

async function observe(t: T, workspaceId: Id<"workspaces">, at: number, paths: string[], gone: string[] = [], etag = "e") {
  await applyTreeObservation(t, { workspaceId, at, rows: paths.map((path) => ({ path, etag })), gone });
}

async function world() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const user = (email: string) => ctx.db.insert("users", { email, emailVerificationTime: now } as never);
    const ownerId = await user("owner@example.test");
    const memberId = await user("member@example.test");
    const ws = await ctx.db.insert("workspaces", {
      slug: "acme",
      displayName: "Acme",
      createdBy: ownerId,
      kind: "shared",
      structureTemplate: "para",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId: ownerId, role: "owner", joinedAt: now });
    await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId: memberId, role: "member", joinedAt: now });
    return { ws, ownerId, memberId };
  });
  await translateMirror(t, ids.ws, RULES);
  await seedTreeRows(t, ids.ws, []);
  await observe(t, ids.ws, 10, FILES);
  // A private note granted by name to the plain member: an access grant the member's names carry.
  await t.run(async (ctx) => {
    const set = await setAccessRow(ctx as unknown as MutationCtx, {
      workspaceId: ids.ws,
      path: "2-areas/granted.md",
      base: "private",
      grantees: [{ kind: "user", userId: ids.memberId, role: "view" }],
      actor: { userId: ids.ownerId, role: "owner" },
    });
    if (!set.ok) throw new Error(`setAccessRow refused: ${set.code}`);
  });
  const since = seqAt(Date.now() - 60 * 60_000);
  // Created, edited and deleted rows after the first copy.
  await observe(t, ids.ws, 40, ["1-projects/new.md", "1-projects/secret/new.md", "2-areas/fresh.md"]);
  await observe(t, ids.ws, 50, ["1-projects/plan.md", "2-areas/granted.md"], [], "v2");
  await observe(t, ids.ws, 60, [], ["1-projects/later.md", "2-areas/mine.md", "1-projects/secret/codes.md"]);
  // Changes under a folder whose move is pending: `skip` drops them.
  await observe(t, ids.ws, 70, ["3-moving/a.md", "3-moving/c.md"], [], "v3");
  await t.run(async (ctx) => {
    await ctx.db.insert("rowMoves", {
      workspaceId: ids.ws,
      from: "3-moving",
      to: "3-moved",
      trash: false,
      state: "moving",
      scope: "private",
      grantedNames: [],
      privacyEtag: null,
      pass: 1,
      moved: 0,
      left: 2,
      now: Date.now(),
      createdAt: Date.now(),
      updatedAt: 0,
    } as Omit<Doc<"rowMoves">, "_id" | "_creationTime">);
  });
  return { t, since, ...ids };
}

type Who = { userId: Id<"users"> } | { pinReader: true };

/** Both catch-ups for one reader and one set of args, each with its reads, from one snapshot of the world. */
async function both(t: T, workspaceId: Id<"workspaces">, who: Who, args: Omit<CatchUpArgs, "workspaceId">) {
  return await t.run(async (raw) => {
    const access = async (ctx: QueryCtx): Promise<Access> => {
      if ("pinReader" in who) return { scope: "team", grantedNames: [READS_AS_GUEST_NAME] };
      const { scope, grantedNames } = await resolveFileAccess(ctx, { actorUserId: who.userId, workspaceId, minimum: "member" });
      return { scope, grantedNames };
    };
    const full = { workspaceId, ...args };
    // Who the reader is is resolved as `changes` resolves it, untouched here and counted apart from the catch-up.
    const resolving = countingReader(raw.db);
    const resolved = await access({ ...raw, db: resolving.db } as unknown as QueryCtx);
    const before = countingReader(raw.db);
    const old = await previousChanges({ ...raw, db: before.db } as unknown as QueryCtx, full, resolved);
    const after = countingReader(raw.db);
    const now = await catchUpFor({ ...raw, db: after.db } as unknown as QueryCtx, full, resolved);
    return { old, now, accessReads: resolving.reads, oldReads: before.reads, newReads: after.reads };
  });
}

/** The token a walk that starts now hands a device: the member's rules. */
async function walkToken(t: T, workspaceId: Id<"workspaces">): Promise<string> {
  const start = await t.query(internal.functions.nodesFeed.walkStart, { workspaceId, now: Date.now() });
  if (start === null) throw new Error("no rules version");
  return start.privacy;
}

const clock = () => Date.now() - 10 * 60_000;

describe("changes answers exactly as before, from fewer reads", () => {
  test("a stale rules token walks, identically", async () => {
    const { t, ws, since, memberId, ownerId } = await world();
    const token = await walkToken(t, ws);
    for (const who of [{ userId: memberId }, { userId: ownerId }, { pinReader: true as const }]) {
      const { old, now } = await both(t, ws, who, { since, privacy: `${token}-stale`, now: clock() });
      expect(old?.full).toBe(true);
      expect(now).toEqual(old);
    }
  });

  test("a cursor older than the log walks, identically", async () => {
    const { t, ws, memberId } = await world();
    const token = await walkToken(t, ws);
    const { old, now } = await both(t, ws, { userId: memberId }, { since: 0, privacy: token, now: clock() });
    expect(old?.full).toBe(true);
    expect(now).toEqual(old);
  });

  test("a page of created, edited and deleted rows, with a pending move skipped, is the same page", async () => {
    const { t, ws, since, memberId, ownerId } = await world();
    const token = await walkToken(t, ws);
    for (const userId of [memberId, ownerId]) {
      const { old, now } = await both(t, ws, { userId }, { since, privacy: token, now: clock() });
      expect(old?.full).toBe(false);
      expect(now).toEqual(old);
      // Not a vacuous comparison: the page names changes, departures and folders, and nothing under the move.
      expect(old?.entries.length).toBeGreaterThan(0);
      expect(old?.gone.length).toBeGreaterThan(0);
      expect(old?.folders.length).toBeGreaterThan(0);
      expect([...(old?.entries ?? []).map((e) => e.path), ...(old?.gone ?? [])].some((p) => p.startsWith("3-moving/"))).toBe(false);
    }
    const member = await both(t, ws, { userId: memberId }, { since, privacy: token, now: clock() });
    expect(member.old?.entries.map((e) => e.path)).toContain("2-areas/granted.md");
    expect(member.old?.entries.map((e) => e.path)).not.toContain("1-projects/secret/new.md");
  });

  test("a short page that says `more`, page by page, is the same", async () => {
    const { t, ws, since, ownerId, memberId } = await world();
    const token = await walkToken(t, ws);
    for (const userId of [ownerId, memberId]) {
      let cursor = since;
      for (let page = 0; page < 20; page += 1) {
        const { old, now } = await both(t, ws, { userId }, { since: cursor, privacy: token, now: clock(), limit: 2 });
        expect(now).toEqual(old);
        if (old === null || old.full || !old.more) break;
        cursor = old.since;
      }
    }
    const first = await both(t, ws, { userId: ownerId }, { since, privacy: token, now: clock(), limit: 2 });
    expect(first.old?.more).toBe(true);
  });

  test("a pin reader judged by a guest's rules gets the same answer", async () => {
    const { t, ws, since } = await world();
    const member = await walkToken(t, ws);
    const walked = await both(t, ws, { pinReader: true }, { since, privacy: member, now: clock() });
    expect(walked.now).toEqual(walked.old);
    // A pin reader told its own (guest) token reads a page, judged by the guest's rules.
    const guestToken = walked.old?.privacy ?? undefined;
    expect(guestToken).not.toBe(member);
    const paged = await both(t, ws, { pinReader: true }, { since, privacy: guestToken, now: clock() });
    expect(paged.old?.full).toBe(false);
    expect(paged.now).toEqual(paged.old);
  });

  test("a folder moved on built paths is in the token, identically", async () => {
    const { t, ws, since, memberId } = await world();
    await t.run(async (ctx) => {
      const tree = await ctx.db.query("nodeTrees").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).unique();
      await ctx.db.patch(tree!._id, { folderMoves: 2 });
    });
    const token = await walkToken(t, ws);
    expect(token).toContain("f2");
    const { old, now } = await both(t, ws, { userId: memberId }, { since, privacy: token, now: clock() });
    expect(old?.full).toBe(false);
    expect(now).toEqual(old);
  });

  test("the query itself answers what the catch-up answers", async () => {
    const { t, ws, since, memberId } = await world();
    const token = await walkToken(t, ws);
    const viaQuery = await t.query(internal.functions.nodesFeed.changes, { actorUserId: memberId, workspaceId: ws, since, privacy: token, now: clock() });
    const { old } = await both(t, ws, { userId: memberId }, { since, privacy: token, now: clock() });
    expect(viaQuery).toEqual(old);
  });

  test("reads: strictly fewer, and the rows, the tree row and the moves each read once", async () => {
    const { t, ws, since, memberId } = await world();
    const token = await walkToken(t, ws);
    const { accessReads, oldReads, newReads } = await both(t, ws, { userId: memberId }, { since, privacy: token, now: clock() });
    // Printed for the pull request's before/after; `access` is `resolveFileAccess`, the same before and after.
    process.stderr.write(
      `nodesFeed.changes reads ${JSON.stringify({
        access: { calls: total(accessReads.calls), docs: total(accessReads.docs), bytes: accessReads.bytes },
        before: { calls: total(oldReads.calls), docs: total(oldReads.docs), bytes: oldReads.bytes, byTable: oldReads.calls },
        after: { calls: total(newReads.calls), docs: total(newReads.docs), bytes: newReads.bytes, byTable: newReads.calls },
      })}\n`,
    );
    expect(total(newReads.calls)).toBeLessThan(total(oldReads.calls));
    expect(total(newReads.docs)).toBeLessThan(total(oldReads.docs));
    expect(newReads.calls.nodeTrees).toBe(1);
    expect(newReads.calls.rowMoves).toBe(1);
    expect(newReads.calls.nodeAccessState ?? 0).toBeLessThanOrEqual(1);
    // Every other table the access rows are rendered from is read no more often than it was, and at most once.
    for (const [table, calls] of Object.entries(newReads.calls)) {
      if (table === "nodes" || table === "get" || table === "nodeLog") continue;
      expect([table, calls]).toEqual([table, Math.min(calls, 1)]);
    }
  });
});
