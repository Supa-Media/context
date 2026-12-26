/**
 * A removed member's grants, where the workspace's notes live in its object (`functions/accessMirrorGrants.ts`):
 * the access mirror leaves them to the object's `ws.write.dropGrantee` and opens no row outbox entry, and every answer
 * but an `ok` that dropped some takes them out in Convex instead. Elsewhere the mirror takes them out itself, as before.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { dropInObject, OUT_OF_TRIES, type GranteeDropper } from "../functions/accessMirrorGrants";
import { againMs, MAX_TRIES, takeGrantsOut } from "../functions/lib/grants/takeGrantsOut";
import { leaveDroppedDomains } from "../functions/lib/domainMembership";
import { gatewayRowsMirrorHandler } from "../functions/lib/gatewayRoutes/rowsMirror";
import { flushMirror } from "../../mcp/src/workspaceStore/mirrorFlush.js";
import { serveWrites } from "../../mcp/src/workspaceStore/serveWrites.js";
import { HELD, NOTE, object, WS } from "../../mcp/test/pushedObject.mjs";
import { addMember, asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function world(home: "object" | "bucket") {
  const t = setupTest();
  const owner = await createUser(t, "drop-owner@example.com");
  await createWorkspace(t, owner, "drop-owner");
  const shared = await createWorkspace(t, owner, "drop-shared", { kind: "shared" });
  const member = await createUser(t, "drop-member@example.com");
  await createWorkspace(t, member, "drop-member");
  await addMember(t, shared, member, "editor", owner);
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: shared, home, since: 0, access: "object" });
    const nodeId = await ctx.db.insert("nodes", { workspaceId: shared, path: "1-projects", name: "1-projects", kind: "folder", observedAt: 1 });
    await ctx.db.insert("nodeAccess", { workspaceId: shared, nodeId, granteeKind: "user", granteeUserId: member, role: "edit", at: 1, source: "owner" });
  });
  return { t, owner, shared, member };
}

const grants = (t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">) =>
  t.run(async (ctx) =>
    await ctx.db.query("nodeAccess").withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("granteeUserId", userId)).collect(),
  );
const outbox = (t: TestConvex) => t.run(async (ctx) => await ctx.db.query("workspaceObjectOutbox").collect());
const scheduled = (t: TestConvex) => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).map((job) => job.name));
const remove = (shared: Id<"workspaces">, member: Id<"users">, by: Id<"users">) => ({
  workspaceId: shared,
  change: { op: "remove_member" as const, userId: String(member), at: 3, by: String(by) },
});

/** The drops booked for later: what each will ask with. */
const again = (t: TestConvex) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("accessMirrorGrants") && job.args[0].tries !== undefined).map((job) => job.args[0]));

/** Every `drop` or `fallback` booked, oldest first. */
const booked = (t: TestConvex, name: "drop" | "fallback") =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("accessMirrorGrants") && job.name.endsWith(name)));

function dropper(answer: unknown | Error) {
  const calls: unknown[] = [];
  const client: GranteeDropper = {
    write: {
      dropGrantee: async (body) => {
        calls.push(body);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
  return { client, calls };
}

const runner = (t: TestConvex) => ({ runMutation: ((ref: unknown, args: unknown) => (t.mutation as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)) as never });

describe("a removed member's grants where the notes live in the object", () => {
  test("the mirror leaves them to the object, schedules the drop, and opens no row outbox entry", async () => {
    const { t, owner, shared, member } = await world("object");
    expect(await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, owner))).toEqual({ applied: true });
    expect(await grants(t, shared, member)).toHaveLength(1);
    expect(await outbox(t)).toEqual([]);
    expect((await scheduled(t)).some((name) => name.includes("accessMirrorGrants"))).toBe(true);
  });

  test("the object's ok is the drop: Convex is left to the object's change, which comes back through the mirror", async () => {
    const { t, owner, shared, member } = await world("object");
    const { client, calls } = dropper({ ok: true, version: 5, dropped: 1 });
    expect(await dropInObject(runner(t), { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner" }, client)).toBe("object");
    expect(calls).toEqual([{ kind: "user", id: member, actor: { role: "owner", userId: owner } }]);
    expect(await grants(t, shared, member)).toHaveLength(1);
  });

  test("an editor who removed them is named as the actor, never the person leaving", async () => {
    const { t, owner, shared, member } = await world("object");
    const { client, calls } = dropper({ ok: true, version: 5, dropped: 1 });
    await dropInObject(runner(t), { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "editor" }, client);
    expect(calls).toEqual([{ kind: "user", id: member, actor: { role: "editor", userId: owner } }]);
  });

  for (const [why, answer] of [
    ["NOT_READY", { ok: false, code: "NOT_READY" }],
    ["a refusal", { ok: false, code: "FORBIDDEN" }],
    ["an ok that dropped none", { ok: true, version: 5, dropped: 0 }],
    ["an ok that does not say how many", { ok: true, version: 5 }],
    ["an unreachable object", new Error("down")],
  ] as const) {
    test(`${why} takes them out in Convex, watched, so the row push carries it`, async () => {
      const { t, owner, shared, member } = await world("object");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { client } = dropper(answer);
      expect(await dropInObject(runner(t), { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner" }, client)).toBe("convex");
      expect(await grants(t, shared, member)).toEqual([]);
      expect((await outbox(t)).length).toBeGreaterThan(0);
    });
  }

  test("no client for the object takes them out in Convex", async () => {
    const { t, owner, shared, member } = await world("object");
    expect(await dropInObject(runner(t), { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner" }, null)).toBe("convex");
    expect(await grants(t, shared, member)).toEqual([]);
  });
});

describe("changes to one person's grants, sent in the order they were made", () => {
  /** The object itself (`apps/mcp`), its changes sent through the mirror's route one at a time. */
  async function leaving() {
    // The pushes Convex schedules for the object are not run here.
    vi.useFakeTimers();
    const { t, owner, shared, member } = await world("object");
    const planId = await t.run((ctx) => ctx.db.insert("nodes", { workspaceId: shared, noteId: NOTE, path: HELD.path, name: "plan.md", kind: "file", observedAt: 1 }));
    const o = await object(HELD, { planId: String(planId) });
    const actor = { role: "owner" as const, userId: String(owner) };
    await o.write("ws.write.access", { path: HELD.path, grantees: [{ kind: "user", id: String(member), role: "view" }], actor }, 200);
    // Rules other than the object's own rendering of the set: it does not judge by it (`accessWrite.js` `judgingSet`).
    await o.push(300, { edit: (rules: { notes: unknown[] }) => ({ ...rules, notes: [] }) } as never);
    const answers: unknown[] = [];
    const client: GranteeDropper = {
      write: {
        dropGrantee: async (body) => {
          answers.push(await (await serveWrites(o.store as never, "ws.write.dropGrantee", { workspaceId: WS, ...body }, 400)).json());
          return answers.at(-1);
        },
      },
    };
    const ask = (over: object = {}, to: GranteeDropper = client) => dropInObject(runner(t), { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner", ...over }, to);
    const leave = () => ask();
    /** Everything queued, sent: how many grants the person has in Convex after each change. */
    const send = async () => {
      const after: [string, number][] = [];
      const done = await flushMirror(o.store as never, async (_workspace: string, changes: { seq: number; op: string }[]) => {
        const applied: number[] = [];
        for (const change of changes) {
          const answer = await t.action(async (ctx) => (await gatewayRowsMirrorHandler(ctx, { workspaceId: shared, changes: [change] })).json());
          expect(answer).toEqual({ applied: [change.seq], skipped: [] });
          applied.push(change.seq);
          after.push([change.op, (await grants(t, shared, member)).length]);
        }
        return { applied, skipped: [] };
      }, () => {});
      expect(done).toEqual({ done: true });
      return after;
    };
    return { t, owner, shared, member, answers, ask, leave, send };
  }

  test("a drop with no answer is asked again, and Convex holds what the last one says", async () => {
    const { t, shared, member, ask, send } = await leaving();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await ask({}, dropper(new Error("down")).client)).toBe("convex");
    expect(await grants(t, shared, member)).toEqual([]);
    const [next] = await again(t);
    expect(next).toMatchObject({ userId: member, tries: 1 });
    expect(await ask(next)).toBe("convex");
    expect((await send()).at(-1)).toEqual(["dropGrantee", 0]);
    expect(await grants(t, shared, member)).toEqual([]);
    expect(await again(t)).toHaveLength(1);
  });

  test("Convex holds what the last one says", async () => {
    const { t, shared, member, answers, leave, send } = await leaving();
    expect(await leave()).toBe("convex");
    expect(answers).toEqual([{ ok: false, code: "NOT_READY" }]);
    expect(await grants(t, shared, member)).toEqual([]);
    const after = await send();
    expect(after).toContainEqual(["access", 1]);
    expect(after.at(-1)).toEqual(["dropGrantee", 0]);
    expect(await grants(t, shared, member)).toEqual([]);
    // The object is sent the access as Convex now has it.
    expect((await outbox(t)).some((entry) => entry.access === true)).toBe(true);
  });
});

describe("a drop is asked again until the object has answered", () => {
  const leaver = async () => {
    const { t, owner, shared, member } = await world("object");
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    return { t, owner, shared, member, args: { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner" as const } };
  };

  for (const [why, answer, times] of [
    ["no answer", new Error("down"), 1],
    ["an answer it does not know", { ok: false, code: "TRY_LATER" }, 1],
    ["NOT_READY", { ok: false, code: "NOT_READY" }, 0],
    ["an ok that dropped some", { ok: true, version: 5, dropped: 1 }, 0],
    ["an ok that dropped none", { ok: true, version: 5, dropped: 0 }, 0],
  ] as const) {
    test(`${why}: ${times === 1 ? "once more" : "not again"}`, async () => {
      const { t, args } = await leaver();
      await dropInObject(runner(t), args, dropper(answer).client);
      expect(await again(t)).toHaveLength(times);
    });
  }

  test("with no object to ask, not again", async () => {
    const { t, args } = await leaver();
    await dropInObject(runner(t), args, null);
    expect(await again(t)).toEqual([]);
  });

  test("it gives up after the last wait, says so, and books the error with the grants out", async () => {
    const { t, shared, member, args } = await leaver();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await dropInObject(runner(t), { ...args, tries: MAX_TRIES - 1 }, dropper(new Error("down")).client);
    expect(await again(t)).toHaveLength(1);
    expect(await booked(t, "fallback")).toHaveLength(1);
    await dropInObject(runner(t), { ...args, tries: MAX_TRIES }, dropper(new Error("down")).client);
    expect(said.mock.calls.flat().join()).toContain("drop_grantee_gave_up");
    expect(await grants(t, shared, member)).toEqual([]);
    const last = (await again(t)).slice(1);
    expect(last).toEqual([{ ...args, tries: MAX_TRIES + 1 }]);
    expect(await booked(t, "fallback")).toHaveLength(1);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", member)).collect()) if (row.workspaceId === shared) await ctx.db.delete(row._id);
    });
    await expect(t.action(internal.functions.accessMirrorGrants.drop, last[0] as never)).rejects.toThrow(OUT_OF_TRIES);
    expect(await booked(t, "drop")).toHaveLength(2);
  });

  test("the error's words are fixed, and nobody is reported who is a member again", async () => {
    const { t, args } = await leaver();
    expect(OUT_OF_TRIES).toBe("A background job ran out of tries");
    expect(await t.action(internal.functions.accessMirrorGrants.drop, { ...args, tries: MAX_TRIES + 1 })).toBe("member");
  });

  test("somebody who is a member again keeps their grants", async () => {
    const { t, shared, member, args } = await leaver();
    expect(await t.action(internal.functions.accessMirrorGrants.drop, { ...args, tries: 1 })).toBe("member");
    expect(await grants(t, shared, member)).toHaveLength(1);
  });

  test("whoever took them off is named with the role that let them, though no longer a member", async () => {
    const { t, owner, shared, member } = await leaver();
    const editor = await createUser(t, "drop-editor@example.com");
    const drops = async () => (await booked(t, "drop")).map((job) => job.args[0].actorRole);
    await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, editor));
    expect(await drops()).toEqual(["editor"]);
    await addMember(t, shared, member, "member", owner);
    await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, member));
    expect(await drops()).toEqual(["editor", "member"]);
  });

  test("a removal decided in the object books its look back too", async () => {
    const { t, owner, shared, member } = await leaver();
    await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, owner));
    const [drop] = await booked(t, "drop");
    const looks = await booked(t, "fallback");
    expect(looks).toHaveLength(1);
    expect(looks[0].args[0]).toMatchObject({ workspaceId: shared, userId: member, job: drop._id, again: { tries: 1 } });
  });

  for (const [how, kind] of [["waiting", "pending"], ["running", "inProgress"]] as const) {
    test(`a removal decided in the object, its first try still ${how}: Convex's own are out at the look back, beside one try`, async () => {
      const { t, owner, shared, member } = await leaver();
      await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, owner));
      const [drop] = await booked(t, "drop");
      const [look] = await booked(t, "fallback");
      if (kind === "inProgress") await t.run(async (ctx) => await ctx.db.patch(drop._id as never, { state: { kind } } as never));
      expect((await booked(t, "drop"))[0].state.kind).toBe(kind);
      expect(await grants(t, shared, member)).toHaveLength(1);
      await t.mutation(internal.functions.accessMirrorGrants.fallback, look.args[0] as never);
      expect(await grants(t, shared, member)).toEqual([]);
      expect(await booked(t, "drop")).toHaveLength(1);
      const looks = await booked(t, "fallback");
      expect(looks).toHaveLength(2);
      expect(looks[1].args[0]).toEqual(look.args[0]);
    });
  }
});

describe("each try is booked with a look back at it", () => {
  const booking = async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { t, owner, shared, member } = await world("object");
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", member)).collect()) if (row.workspaceId === shared) await ctx.db.delete(row._id);
      await takeGrantsOut(ctx, { workspaceId: shared, userId: member, actorUserId: owner, actorRole: "owner" });
    });
    const [look] = await booked(t, "fallback");
    const back = (over: object = {}) => t.mutation(internal.functions.accessMirrorGrants.fallback, { ...look.args[0], ...over } as never);
    return { t, owner, shared, member, look, back };
  };

  test("one try and one look back, and Convex's own grants are out at once", async () => {
    const { t, shared, member, look } = await booking();
    const drops = await booked(t, "drop");
    expect(drops).toHaveLength(1);
    expect(look.args[0]).toMatchObject({ userId: member, job: drops[0]._id, again: { actorRole: "owner", tries: 1 } });
    expect(look.scheduledTime).toBeGreaterThan(drops[0].scheduledTime);
    expect(await grants(t, shared, member)).toEqual([]);
  });

  test("a try that never finished is made again, with its own look back", async () => {
    const { t, look, back } = await booking();
    await t.run(async (ctx) => await ctx.scheduler.cancel(look.args[0].job));
    await back();
    const drops = await booked(t, "drop");
    expect(drops.map((job) => job.args[0].tries)).toEqual([undefined, 1]);
    const looks = await booked(t, "fallback");
    expect(looks.at(-1)?.args[0]).toMatchObject({ job: drops[1]._id, again: { tries: 2 } });
  });

  test("a try that is only late is looked at again, with no second try beside it", async () => {
    const { t, look, back } = await booking();
    expect((await booked(t, "drop"))[0].state.kind).toBe("pending");
    await back();
    expect(await booked(t, "drop")).toHaveLength(1);
    const looks = await booked(t, "fallback");
    expect(looks).toHaveLength(2);
    expect(looks[1].args[0]).toEqual(look.args[0]);
  });

  test("a try that finished is left alone", async () => {
    const { t, back } = await booking();
    // No gateway is set up here, so the try ends in Convex's own cleanup and asks for nothing more.
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect((await booked(t, "drop"))[0].state.kind).toBe("success");
    await back();
    expect(await booked(t, "drop")).toHaveLength(1);
  });

  test("somebody who is a member again keeps their grants, and nothing more is booked", async () => {
    const { t, owner, shared, member, back } = await booking();
    await addMember(t, shared, member, "member", owner);
    await t.run(async (ctx) => {
      const node = await ctx.db.query("nodes").first();
      await ctx.db.insert("nodeAccess", { workspaceId: shared, nodeId: node!._id, granteeKind: "user", granteeUserId: member, role: "view", at: 2, source: "owner" });
    });
    await back();
    expect(await grants(t, shared, member)).toHaveLength(1);
    expect(await booked(t, "drop")).toHaveLength(1);
  });

  test("the waits are short, and half an hour at most", () => {
    expect([1, 2, 3, 4, MAX_TRIES].map(againMs)).toEqual([10_000, 60_000, 300_000, 1_800_000, 1_800_000]);
  });
});

describe("a person's grants, taken out in one place", () => {
  for (const home of ["object", "bucket"] as const) {
    const asked = home === "object" ? 1 : 0;
    const setup = async () => {
      const w = await world(home);
      // Members decided in Convex.
      await w.t.run(async (ctx) => {
        const row = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.shared)).unique();
        await ctx.db.patch(row!._id, { access: "convex" });
      });
      vi.useFakeTimers();
      return w;
    };
    const out = async (t: TestConvex, shared: Id<"workspaces">, member: Id<"users">, by: object) => {
      expect(await grants(t, shared, member)).toEqual([]);
      const drops = await booked(t, "drop");
      expect(drops).toHaveLength(asked);
      expect(await booked(t, "fallback")).toHaveLength(asked);
      if (asked === 1) expect(drops[0].args[0]).toMatchObject({ workspaceId: shared, userId: member, ...by });
    };

    test(`taken off by an owner, notes in the ${home}`, async () => {
      const { t, owner, shared, member } = await setup();
      expect(await asUser(t, owner).mutation(api.functions.workspaces.removeMember, { workspaceId: shared, userId: member })).toEqual({ removed: true });
      await out(t, shared, member, { actorUserId: owner, actorRole: "owner" });
    });

    test(`leaving, notes in the ${home}`, async () => {
      const { t, shared, member } = await setup();
      expect(await asUser(t, member).mutation(api.functions.workspaces.leaveWorkspace, { workspaceId: shared })).toEqual({ left: true });
      await out(t, shared, member, { actorUserId: member, actorRole: "member" });
    });

    test(`leaving with an email domain, notes in the ${home}`, async () => {
      const { t, shared, member } = await setup();
      await t.run(async (ctx) => {
        const row = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", member)).filter((q) => q.eq(q.field("workspaceId"), shared)).unique();
        await ctx.db.patch(row!._id, { viaDomain: "gone.example" });
        await leaveDroppedDomains(ctx, member);
      });
      await out(t, shared, member, { actorUserId: member, actorRole: "member" });
    });
  }
});

describe("a removed member's grants where the notes are in the bucket", () => {
  test("the mirror takes them out itself, with nothing scheduled for the object", async () => {
    const { t, owner, shared, member } = await world("bucket");
    expect(await t.mutation(internal.functions.accessMirror.apply, remove(shared, member, owner))).toEqual({ applied: true });
    expect(await grants(t, shared, member)).toEqual([]);
    expect((await scheduled(t)).some((name) => name.includes("accessMirrorGrants"))).toBe(false);
  });
});
