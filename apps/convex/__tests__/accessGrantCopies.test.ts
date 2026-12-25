// @vitest-environment node
/**
 * A list changed in a workspace's object, all the way to each person's own object and back to a read
 * (`apps/mcp/src/workspaceStore/accessWrite.js` → `functions/objectAccessMirror.ts` → `lib/accessHandOff/flush.ts` →
 * `functions/accessObjectPush.ts` → `apps/mcp/src/workspaceStore/personRows.js` → `serve.js` `judgeFor`).
 *
 * Both objects are the real modules over SQLite; the control plane is `convex-test`. In every case each person's copy
 * must match the list as it stands after each change.
 *
 * Every value is fake (example.com).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { drainOnce, type PushDoor } from "../functions/accessObjectPush";
import type { AccessDoor } from "../functions/lib/accessObjects/door";
import { hashOneTimeCode } from "../functions/lib/oneTimeCodes";
import { addMember, asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { durableSqlite } from "../../mcp/test/durableSqlite.mjs";
import { writeAccess, keepRules } from "../../mcp/src/workspaceStore/accessWrite.js";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../../mcp/src/workspaceStore/members.js";
import { grantFacts } from "../../mcp/src/workspaceStore/grantFacts.js";
import { memberRowGrants } from "../../mcp/src/workspaceStore/rowNames.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { personRows } from "../../mcp/src/workspaceStore/personRows.js";
import { judgeFor } from "../../mcp/src/workspaceStore/serve.js";

type Role = "view" | "edit";
type Grantee = { kind: "user" | "group" | "email" | "members"; id: string; role: Role };

const PLAN = "projects/plan.md";
const NOTE = "0190aaaa-0000-7000-8000-00000000000a";

// The control plane schedules each push itself; here `settle` sends them, so nothing scheduled runs beside it.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "copies-owner@example.com");
  const shared = await createWorkspace(t, owner, "copies-shared", { kind: "shared" });
  const ada = await createUser(t, "copies-ada@example.com");
  const adaPersonal = await createWorkspace(t, ada, "copies-ada");
  const ben = await createUser(t, "copies-ben@example.com");
  const benPersonal = await createWorkspace(t, ben, "copies-ben");
  await addMember(t, shared, ada, "member", owner);
  await addMember(t, shared, ben, "member", owner);
  const { rowId, crew } = await t.run(async (ctx) => {
    const now = Date.now();
    const crew = await ctx.db.insert("workspaceGroups", { workspaceId: shared, name: "crew", createdBy: owner, createdAt: now });
    await ctx.db.insert("workspaceGroupMembers", { workspaceId: shared, groupId: crew, userId: ada, addedBy: owner, addedAt: now } as never);
    const rowId = await ctx.db.insert("nodes", { workspaceId: shared, path: PLAN, name: "plan.md", kind: "file", noteId: NOTE, observedAt: 1, access: { base: "private" } } as never);
    const state = await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", shared)).unique();
    if (state === null) await ctx.db.insert("nodeAccessState", { workspaceId: shared, version: 5, orphans: [], pending: [] });
    else await ctx.db.patch(state._id, { version: 5 });
    for (const workspaceId of [shared, adaPersonal, benPersonal]) {
      const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      const homes = { home: "object" as const, access: "object" as const, personAccess: "object" as const };
      if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, since: 0, ...homes });
      else await ctx.db.patch(held._id, homes);
    }
    return { rowId: String(rowId), crew };
  });

  // The shared workspace's object.
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const facts = grantFacts(sql);
  const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, facts as never) } as never);
  rows.put([{ id: rowId, noteId: NOTE, path: PLAN, kind: "file", at: 1 }]);
  access.put({ version: 5, rows: [{ token: NOTE, kind: "file", path: PLAN, base: "private", grantees: [] }], pending: [], accounts: false, sealsChats: false, moving: 0 });
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  members.put("members", [
    { userId: String(owner), personalWorkspaceId: "copiesOwner", role: "owner", groups: [], at: 1 },
    { userId: String(ada), personalWorkspaceId: String(adaPersonal), role: "member", groups: ["crew"], at: 1 },
    { userId: String(ben), personalWorkspaceId: String(benPersonal), role: "member", groups: [], at: 1 },
  ]);
  members.setHome("object");
  let clock = 10;
  keepRules({ rows, access, now: clock }, 5);

  // Each person's own object.
  const people = new Map([adaPersonal, benPersonal].map((id) => [String(id), personRows(durableSqlite().sql)]));
  const door: PushDoor = (workspaceId) =>
    ({
      table: (name: string) => ({
        snapshot: async (page: never) => people.get(String(workspaceId))!.snapshot(name === "sharedToMe" ? "shared" : name, page),
        digest: async () => ({ count: 0, sha: "" }),
      }),
      setHome: async () => {},
    }) as unknown as AccessDoor;

  let factsLand = true;
  const objects = () => ({ grantFacts: { put: async (sent: never[], at: number) => (factsLand ? facts.put(sent, at) : { error: "unavailable" }) } }) as never;

  /** Every push the control plane has queued, sent: the workspace's, which ends as `own`, then each person's. */
  const settle = async (own: "done" | "failed" = "done") => {
    // Each push is a later read than the last, as the objects ask of a copy.
    vi.setSystemTime(Date.now() + 1000);
    for (const id of [shared, adaPersonal, benPersonal]) expect(await t.action(async (ctx) => await drainOnce(ctx, id, door, objects))).toBe(id === shared ? own : "done");
  };
  /** The owner sets the note's whole list in the object, and the change is written behind it and carried on. */
  const setList = async (grantees: Grantee[], { sent = true } = {}) => {
    clock += 1;
    const result = writeAccess({ rows, access, now: clock }, { path: PLAN, grantees, actor: { role: "owner", userId: String(owner) } });
    expect(result.answer.ok).toBe(true);
    const answer = await t.mutation(internal.functions.objectAccessMirror.access, { workspaceId: shared, objectAt: clock, record: result.change!.record as never });
    expect(answer).toEqual({ applied: true });
    if (sent) await settle();
  };
  /** The names a person's own object gives their session here. */
  const names = (personal: Id<"workspaces">): string[] => {
    const row = people.get(String(personal))!.live("reach").find((entry: { workspaceId?: string }) => entry.workspaceId === String(shared));
    return [...((row?.rowNames as string[] | undefined) ?? [])];
  };
  const reads = (userId: Id<"users">, personal: Id<"workspaces">): boolean =>
    judgeFor(rows, { scope: "team", groups: names(personal).map((name) => `@${name}`), userId: String(userId) } as never, members as never).sees(rows.byPath(PLAN));

  // The copy each person starts from.
  await t.mutation(internal.functions.accessReachResend.resend, { dryRun: false });
  await settle();
  return {
    t,
    crew,
    queued: async () => (await t.run((ctx) => ctx.db.query("accessObjectOutbox").collect())).map((entry) => ({ workspaceId: String(entry.workspaceId), tables: entry.tables })),
    /** A change to the row's base alone, written behind the object. */
    setBase: async (base: "private" | "team") => {
      clock += 1;
      const result = writeAccess({ rows, access, now: clock }, { path: PLAN, base, actor: { role: "owner", userId: String(owner) } });
      return await t.mutation(internal.functions.objectAccessMirror.access, { workspaceId: shared, objectAt: clock, record: result.change!.record as never });
    },
    setList,
    settle,
    /** The workspace's own pushes alone, sent. */
    sendFacts: async () => {
      vi.setSystemTime(Date.now() + 1000);
      expect(await t.action(async (ctx) => await drainOnce(ctx, shared, door, objects))).toBe("done");
    },
    /** As an object is before it is sent any: none held, none on their way. */
    forgetFacts: async () => {
      sql.exec("DELETE FROM ws_grant_facts");
      await t.run(async (ctx) => {
        for (const entry of await ctx.db.query("accessObjectOutbox").collect()) await ctx.db.delete(entry._id);
      });
    },
    landFacts: (land: boolean) => void (factsLand = land),
    benId: ben,
    ada: { grant: (role: Role = "view"): Grantee => ({ kind: "user", id: String(ada), role }), names: () => names(adaPersonal), reads: () => reads(ada, adaPersonal) },
    ben: { grant: (role: Role = "view"): Grantee => ({ kind: "user", id: String(ben), role }), names: () => names(benPersonal), reads: () => reads(ben, benPersonal) },
  };
}

/** `userId` adds `email` on Account settings and types back the code mailed to it. */
async function addEmail(t: TestConvex, userId: Id<"users">, email: string) {
  const code = "112233";
  const hashedCode = await hashOneTimeCode("sign-in-email", code);
  await t.run((ctx) => ctx.db.insert("signInEmailCodes", { userId, email, hashedCode, wrongTries: 0, expiresAt: Date.now() + 60_000 }));
  expect(await asUser(t, userId).action(api.functions.signInEmails.confirmAddEmail, { code })).toEqual({ status: "added" });
}

const VIEW = `#${NOTE}`;
const EDIT = `#${NOTE}!edit`;

describe("a list set in the workspace's object queues reach for its holders", () => {
  test("by name", async () => {
    const { ada, ben, setList } = await world();
    expect([ada.reads(), ben.reads()]).toEqual([false, false]);
    await setList([ada.grant(), ben.grant()]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
    await setList([ben.grant()]);
    expect(ada.names()).toEqual([]);
    expect(ben.names()).toEqual([VIEW]);
    expect([ada.reads(), ben.reads()]).toEqual([false, true]);
  });

  test("by role", async () => {
    const { ada, ben, setList } = await world();
    await setList([ada.grant("edit"), ben.grant("edit")]);
    expect(ada.names()).toEqual([VIEW, EDIT]);
    await setList([ada.grant("view"), ben.grant("edit")]);
    expect(ada.names()).toEqual([VIEW]);
    expect(ben.names()).toEqual([VIEW, EDIT]);
    await setList([ada.grant("edit"), ben.grant("edit")]);
    expect(ada.names()).toEqual([VIEW, EDIT]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
  });

  test("by group", async () => {
    const { ada, ben, crew, setList } = await world();
    await setList([{ kind: "group", id: String(crew), role: "view" }, ben.grant()]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
    await setList([ben.grant()]);
    expect(ada.names()).toEqual([]);
    expect([ada.reads(), ben.reads()]).toEqual([false, true]);
  });

  test("by every member", async () => {
    const { ada, ben, setList } = await world();
    await setList([{ kind: "members", id: "members", role: "view" }, ben.grant()]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
    await setList([ben.grant()]);
    expect(ada.names()).toEqual([]);
    expect([ada.reads(), ben.reads()]).toEqual([false, true]);
  });

  test("by email", async () => {
    const { ada, ben, setList } = await world();
    await setList([{ kind: "email", id: "copies-ada@example.com", role: "view" }, ben.grant()]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
    await setList([ben.grant()]);
    expect(ada.names()).toEqual([]);
    expect([ada.reads(), ben.reads()]).toEqual([false, true]);
  });

  test("by name and by group at once", async () => {
    const { ada, ben, crew, setList } = await world();
    await setList([{ kind: "group", id: String(crew), role: "view" }, ada.grant(), ben.grant()]);
    await setList([ada.grant(), ben.grant()]);
    expect(ada.names()).toEqual([VIEW]);
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
  });

  test("a row name is read against the row's list", async () => {
    const { ada, ben, setList } = await world();
    for (const grant of [ada.grant(), { kind: "members", id: "members", role: "view" } as Grantee]) {
      await setList([grant, ben.grant()]);
      expect([ada.reads(), ben.reads()]).toEqual([true, true]);
      await setList([ben.grant()], { sent: false });
      expect(ada.names()).toEqual([VIEW]);
      expect([ada.reads(), ben.reads()]).toEqual([false, true]);
    }
  });

  test("a group on the list is read by its members", async () => {
    const { ada, ben, crew, setList, sendFacts } = await world();
    const crewGrant: Grantee = { kind: "group", id: String(crew), role: "view" };
    await setList([ada.grant(), ben.grant(), crewGrant]);
    await setList([crewGrant], { sent: false });
    await sendFacts();
    expect(ben.names()).toEqual([VIEW]);
    expect([ada.reads(), ben.reads()]).toEqual([true, false]);
  });

  test("an address on the list is read by the account that holds it", async () => {
    const { ada, ben, setList, sendFacts } = await world();
    for (const address of ["copies-ben@example.com", "copies-nobody@example.com"]) {
      const grant: Grantee = { kind: "email", id: address, role: "view" };
      await setList([ada.grant(), ben.grant(), grant]);
      await setList([grant], { sent: false });
      await sendFacts();
      expect(ada.names()).toEqual([VIEW]);
      expect([ada.reads(), ben.reads()]).toEqual([false, address === "copies-ben@example.com"]);
    }
  });

  test("an address confirmed later is known by the time its reach lands, or once its push does", async () => {
    for (const land of [true, false]) {
      const { t, ben, benId, landFacts, setList, settle } = await world();
      await setList([{ kind: "email", id: "copies-later@example.com", role: "view" }]);
      expect(ben.reads()).toBe(false);
      await addEmail(t, benId, "copies-later@example.com");
      landFacts(land);
      await settle(land ? "done" : "failed");
      expect(ben.names()).toEqual([VIEW]);
      expect(ben.reads()).toBe(land);
      landFacts(true);
      await settle();
      expect(ben.reads()).toBe(true);
    }
  });

  test("a list whose facts were never sent is read by them once every workspace is sent them", async () => {
    const { t, ada, ben, setList, forgetFacts, sendFacts } = await world();
    const adas: Grantee = { kind: "email", id: "copies-ada@example.com", role: "view" };
    await setList([ben.grant(), adas]);
    await setList([adas], { sent: false });
    await forgetFacts();
    expect([ada.reads(), ben.reads()]).toEqual([true, true]);
    expect(await t.mutation(internal.functions.accessReachResend.resend, { dryRun: true })).toMatchObject({ facts: 3 });
    await sendFacts();
    expect(ben.reads()).toBe(true);
    await t.mutation(internal.functions.accessReachResend.resend, { dryRun: false });
    await sendFacts();
    expect([ada.reads(), ben.reads()]).toEqual([true, false]);
  });

  test("a change to the base alone queues no reach", async () => {
    const { ada, ben, queued, setBase, setList } = await world();
    await setList([ada.grant(), ben.grant()]);
    expect(await setBase("team")).toEqual({ applied: true });
    expect(await queued()).toEqual([]);
  });
});
