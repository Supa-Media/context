/**
 * `treeSignals.treeSignal` answers exactly as before for every reader, and an owner's subscription no longer reads
 * the names it threw away (Convex overage cut: the Nov 12 - Dec 12 cycle put `treeSignals.treeSignal` at 7.8 GB of
 * database I/O; the console subscribes to it for the open workspace, for everybody, all the time).
 *
 * Before, the query asked `resolveFileAccess`: the role check and then the names (groups, handles, the access rows,
 * proven addresses). But `audiencesOf("private", names)` is `["private"]` whatever the names are, so for an owner
 * the names were read on every refresh and dropped. Now it asks `resolveFileRole` (the same doors, in the same
 * order, refusing the same callers, inside the same `try` that answers `null`) and reads the names with `namesFor`
 * only when the scope is `team`. The per-audience row reads after that are unchanged.
 *
 * `previousTreeSignal` below is the handler as it stood on main at f0c319cc1, verbatim but for `args.workspaceId`
 * becoming `workspaceId`. Every value is fake. This repository is public.
 *
 * ## Sabotage record
 *
 * Applied, this file run, named test observed failing, reverted.
 *
 *  1. Names skipped for every reader (`audiencesOf(scope, [])`). → "every reader answers as before" fails (the
 *     group holder, the handle holder and the row-grant holder lose their newer stamps; the pin reader is served
 *     `team`).
 *  2. Names read for the owner too (the `scope === "private"` branch removed). → "an owner reads none of the names"
 *     fails (`workspaceGroupMembers`, `nodeAccessState`, `signInEmails` are read again).
 *  3. A refusal let in at `team` (the role asked at `editor`, its error caught and answered `team`). → "every reader
 *     answers as before" (Dan and the stranger are served a stamp) and the pin reader's test fail.
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { callerId, resolveFileAccess } from "../functions/files";
import { READS_AS_GUEST } from "../functions/lib/privacy";
import { nodeAt } from "../functions/lib/nodes/paths";
import { setAccessRow, type GranteeInput } from "../functions/lib/nodes/setAccess";
import { audiencesOf } from "../functions/lib/treeAudiences";
import { newestTreeSignal } from "../functions/treeSignals";
import {
  addMember,
  asUser,
  createUser,
  createWorkspace,
  provenSessionFor,
  seedTreeRows,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";
import { countingReader, total, type Reads } from "./nodes/readCounter.helpers";
import { migrate, pinnedWorld } from "./pinnedReaders.helpers";

/* ------------------------------ the code before this change, verbatim ------------------------------ */

async function previousTreeSignal(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<number | null> {
  let access: Awaited<ReturnType<typeof resolveFileAccess>>;
  try {
    access = await resolveFileAccess(ctx, {
      actorUserId: await callerId(ctx),
      workspaceId: workspaceId,
      minimum: "member",
    });
  } catch {
    return null;
  }
  const { scope, grantedNames } = access;
  let newest: number | null = null;
  for (const audience of audiencesOf(scope, grantedNames)) {
    const row = await ctx.db
      .query("treeSignals")
      .withIndex("by_workspace_audience", (q) =>
        q.eq("workspaceId", workspaceId).eq("audience", audience),
      )
      .unique();
    if (row !== null && (newest === null || row.at > newest)) newest = row.at;
  }
  return newest;
}

/* ------------------------------------------- the world ------------------------------------------- */

/** A function run in a query-shaped transaction as this person, or as nobody. */
async function runAs<T>(t: TestConvex, userId: Id<"users"> | null, fn: (ctx: QueryCtx) => Promise<T>): Promise<T> {
  if (userId === null) return await t.run(async (ctx) => await fn(ctx as unknown as QueryCtx));
  const sessionId = await provenSessionFor(t, userId);
  return await t
    .withIdentity({ subject: `${userId}|${sessionId}`, issuer: "https://test.invalid" })
    .run(async (ctx) => await fn(ctx as unknown as QueryCtx));
}

const PLAN = "1-projects/plan.md";
const LEADS = "leads";
const CAROL = "carol";

interface World {
  t: TestConvex;
  ws: Id<"workspaces">;
  owner: Id<"users">;
  editor: Id<"users">;
  /** In the `leads` group. */
  alice: Id<"users">;
  /** Granted `PLAN` by name on its row. */
  bob: Id<"users">;
  /** Holds the handle `carol` (her personal workspace's slug). */
  carol: Id<"users">;
  /** A member with no group, no handle and no grant. */
  nina: Id<"users">;
  /** Removed after joining. */
  dan: Id<"users">;
  stranger: Id<"users">;
  planToken: string;
}

async function setRow(t: TestConvex, ws: Id<"workspaces">, owner: Id<"users">, path: string, base: "private" | "team", grantees: GranteeInput[] = []) {
  const result = await t.run(async (ctx) =>
    await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: ws, path, base, grantees, actor: { userId: owner, role: "owner" } }),
  );
  if (!result.ok) throw new Error(`setAccessRow refused ${path}: ${result.code}`);
}

/**
 * Acme, a shared workspace in rows mode, with a signal row for every audience its readers hold. The owner is in many
 * groups and holds several addresses, and many rows grant an address, so the names an owner used to read are the
 * size they are in a busy workspace.
 */
async function world(): Promise<World> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.test");
  const editor = await createUser(t, "editor@example.test");
  const alice = await createUser(t, "alice@example.test");
  const bob = await createUser(t, "bob@example.test");
  const carol = await createUser(t, "carol@example.test");
  const nina = await createUser(t, "nina@example.test");
  const dan = await createUser(t, "dan@example.test");
  const stranger = await createUser(t, "stranger@example.test");
  await createWorkspace(t, owner, "own");
  await createWorkspace(t, carol, CAROL);
  const ws = await createWorkspace(t, owner, "acme", { kind: "shared", displayName: "Acme" });
  for (const [user, role] of [[editor, "editor"], [alice, "member"], [bob, "member"], [carol, "member"], [nina, "member"], [dan, "member"]] as const) {
    await addMember(t, ws, user, role, owner);
  }
  const groups = await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 });
    const leads = await ctx.db.insert("workspaceGroups", { workspaceId: ws, name: LEADS, createdBy: owner, createdAt: now } as never);
    await ctx.db.insert("workspaceGroupMembers", { groupId: leads, workspaceId: ws, userId: alice, addedBy: owner, addedAt: now } as never);
    const ids: Id<"workspaceGroups">[] = [];
    for (let i = 0; i < 20; i++) {
      const group = await ctx.db.insert("workspaceGroups", { workspaceId: ws, name: `team-${i}`, createdBy: owner, createdAt: now } as never);
      await ctx.db.insert("workspaceGroupMembers", { groupId: group, workspaceId: ws, userId: owner, addedBy: owner, addedAt: now } as never);
      ids.push(group as Id<"workspaceGroups">);
    }
    for (let i = 0; i < 5; i++) await ctx.db.insert("signInEmails", { userId: owner, email: `owner.${i}@example.test`, addedAt: now });
    return ids;
  });
  const many = Array.from({ length: 40 }, (_, i) => `3-resources/note-${String(i).padStart(2, "0")}.md`);
  await seedTreeRows(t, ws, ["1-projects/", PLAN, "3-resources/", ...many, "index.md"]);
  await setRow(t, ws, owner, "1-projects", "team");
  await setRow(t, ws, owner, PLAN, "private", [{ kind: "user", userId: bob, role: "view" }]);
  for (const [i, path] of many.entries()) {
    await setRow(t, ws, owner, path, "private", [
      { kind: "email", email: `owner.${i % 5}@example.test`, role: "view" },
      { kind: "group", groupId: groups[i % groups.length], role: "view" },
    ]);
  }
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", ws).eq("userId", dan))
      .unique();
    await ctx.db.delete(row!._id);
    // The setup's own changes stamped some audiences; each test sets the stamps it means.
    for (const signal of await ctx.db.query("treeSignals").collect()) await ctx.db.delete(signal._id);
  });
  const planToken = await t.run(async (ctx) => {
    const row = await nodeAt(ctx.db, ws, PLAN);
    return `@#${row!.noteId ?? row!._id}`;
  });
  return { t, ws, owner, editor, alice, bob, carol, nina, dan, stranger, planToken };
}

/** Set each audience's stamp, inserting the rows that are missing. Written directly: the stamps are the input here. */
async function stamp(t: TestConvex, ws: Id<"workspaces">, stamps: Record<string, number>) {
  await t.run(async (ctx) => {
    for (const [audience, at] of Object.entries(stamps)) {
      const row = await ctx.db
        .query("treeSignals")
        .withIndex("by_workspace_audience", (q) => q.eq("workspaceId", ws).eq("audience", audience))
        .unique();
      if (row === null) await ctx.db.insert("treeSignals", { workspaceId: ws, audience, at });
      else await ctx.db.patch(row._id, { at });
    }
  });
}

async function compare(t: TestConvex, ws: Id<"workspaces">, people: Record<string, Id<"users"> | null>, label: string) {
  const answers: Record<string, number | null> = {};
  for (const [who, userId] of Object.entries(people)) {
    const before = await runAs(t, userId, (ctx) => previousTreeSignal(ctx, ws));
    const body = await runAs(t, userId, (ctx) => newestTreeSignal(ctx, ws));
    const served =
      userId === null
        ? await t.query(api.functions.treeSignals.treeSignal, { workspaceId: ws })
        : await asUser(t, userId).query(api.functions.treeSignals.treeSignal, { workspaceId: ws });
    expect(body, `${label}: ${who}`).toEqual(before);
    expect(served, `${label}: ${who}, served`).toEqual(before);
    answers[who] = served;
  }
  return answers;
}

/* --------------------------------------------- tests --------------------------------------------- */

describe("treeSignal answers as before", () => {
  test("every reader answers as before, and as each moves its own stamp", async () => {
    const w = await world();
    // A context that existed and is gone: its id is well formed and names nothing.
    const missing = await createWorkspace(w.t, w.stranger, "gone", { kind: "shared", displayName: "Gone" });
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", missing)).collect()) {
        await ctx.db.delete(row._id);
      }
      await ctx.db.delete(missing);
    });
    const people = {
      owner: w.owner, editor: w.editor, alice: w.alice, bob: w.bob, carol: w.carol, nina: w.nina,
      dan: w.dan, stranger: w.stranger, nobody: null,
    };
    const audiences = ["private", "team", `@${LEADS}`, `@${CAROL}`, w.planToken, READS_AS_GUEST];

    // No rows at all: everybody is told "never".
    const empty = await compare(w.t, w.ws, people, "no stamps");
    expect(Object.values(empty).every((value) => value === null)).toBe(true);

    // Each audience in turn the newest, the rest older: whoever holds it is told its stamp, as before.
    let base = 1_000;
    for (const newest of audiences) {
      base += 100;
      await stamp(w.t, w.ws, Object.fromEntries(audiences.map((a, i) => [a, a === newest ? base + 50 : base + i])));
      await compare(w.t, w.ws, people, `newest ${newest}`);
    }

    // The cases are the ones claimed: the owner reads `private`, a group's and a handle's names reach their holders,
    // refusals are null. A row's own names are its object's to give, so Bob is told what the team is.
    await stamp(w.t, w.ws, { private: 9_000, team: 9_001, [`@${LEADS}`]: 9_002, [`@${CAROL}`]: 9_003, [w.planToken]: 9_004, [READS_AS_GUEST]: 9_005 });
    const last = await compare(w.t, w.ws, people, "distinct");
    expect(last).toEqual({
      owner: 9_000, editor: 9_001, alice: 9_002, bob: 9_001, carol: 9_003, nina: 9_001, dan: null, stranger: null, nobody: null,
    });
    // A context that does not exist answers null, for the owner of another one as for anybody.
    for (const userId of [w.owner, w.alice, null]) {
      expect(await runAs(w.t, userId, (ctx) => previousTreeSignal(ctx, missing))).toBeNull();
      expect(await runAs(w.t, userId, (ctx) => newestTreeSignal(ctx, missing))).toBeNull();
    }
  });

  test("a pin reader reads as a guest, a real member and the owner as before, before and after the migration", async () => {
    const w = await pinnedWorld();
    const outsider = await createUser(w.t, "outsider@example.invalid");
    const people = { staff: w.staff, mel: w.mel, tess: w.tess, outsider, nobody: null };
    for (const phase of ["before", "after"] as const) {
      if (phase === "after") await migrate(w);
      const guestNames = await runAs(w.t, w.tess, async (ctx) =>
        (await resolveFileAccess(ctx, { actorUserId: w.tess, workspaceId: w.pinned, minimum: "member" })).grantedNames,
      );
      if (phase === "after") expect(guestNames.map((name) => `@${name}`)).toContain(READS_AS_GUEST);
      const audiences = ["private", "team", READS_AS_GUEST, ...guestNames.map((name) => `@${name}`)];
      let base = phase === "before" ? 20_000 : 30_000;
      for (const newest of [...new Set(audiences)]) {
        base += 100;
        await stamp(w.t, w.pinned, Object.fromEntries(audiences.map((a, i) => [a, a === newest ? base + 50 : base + i])));
        await compare(w.t, w.pinned, people, `${phase}, newest ${newest}`);
      }
    }
  });
});

describe("reads", () => {
  async function count(t: TestConvex, userId: Id<"users">, ws: Id<"workspaces">, run: (ctx: QueryCtx, ws: Id<"workspaces">) => Promise<number | null>) {
    return await runAs(t, userId, async (ctx) => {
      const { db, reads } = countingReader(ctx.db as unknown as MutationCtx["db"]);
      const answer = await run({ ...ctx, db } as QueryCtx, ws);
      return { answer, reads };
    });
  }

  const docs = (reads: Reads) => total(reads.docs);

  test("an owner reads none of the names, and fewer documents, calls and bytes", async () => {
    const w = await world();
    await stamp(w.t, w.ws, { private: 5, team: 6, [`@${LEADS}`]: 7 });
    const before = await count(w.t, w.owner, w.ws, previousTreeSignal);
    const after = await count(w.t, w.owner, w.ws, newestTreeSignal);
    expect(after.answer).toBe(before.answer);
    // The names: groups, handles (and the accounts behind them), the access rows and the addresses an email grant is
    // matched against. On this fixture, before: 50 calls, 65 documents, ~25.4 KB; after: 5 calls, 4 documents, ~0.76 KB.
    for (const table of ["workspaceGroupMembers", "workspaceGroups", "names", "users", "nodeAccessState", "signInEmails"]) {
      expect(after.reads.calls[table] ?? 0, table).toBe(0);
    }
    expect(before.reads.calls.workspaceGroupMembers ?? 0).toBeGreaterThan(0);
    expect(total(after.reads.calls)).toBeLessThan(total(before.reads.calls));
    expect(docs(after.reads)).toBeLessThan(docs(before.reads));
    expect(after.reads.bytes).toBeLessThan(before.reads.bytes);
    // The owner's one signal row is still one indexed unique read, as before.
    expect(after.reads.calls.treeSignals).toBe(1);
    expect(before.reads.calls.treeSignals).toBe(1);
  });

  test("every other reader reads exactly what it read before", async () => {
    const w = await world();
    await stamp(w.t, w.ws, { private: 5, team: 6, [`@${LEADS}`]: 7, [`@${CAROL}`]: 8, [w.planToken]: 9 });
    for (const userId of [w.editor, w.alice, w.bob, w.carol, w.nina, w.dan, w.stranger]) {
      const before = await count(w.t, userId, w.ws, previousTreeSignal);
      const after = await count(w.t, userId, w.ws, newestTreeSignal);
      expect(after.answer).toBe(before.answer);
      expect(after.reads).toEqual(before.reads);
    }
  });
});
