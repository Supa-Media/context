/**
 * `audit.listEvents` reads each actor once per call, and answers exactly as it did when it read the actor per row.
 *
 * The trail asks for up to 200 rows, and those rows are a handful of people repeated, so reading the actor's user
 * document on every row read the same few documents again and again. `eventRows` now keeps the actors it has read for
 * the call. Nothing else moves: which rows, their order, `paths`, `pathsWithheld`, `details`, the chat homes skip (a
 * skipped row's actor is never read), and a deleted actor's `actorEmail: undefined`.
 *
 * `previousRows` below is the uncached loop with the same personal client gate, `ctx.db` becoming `db` and the two flags it
 * computed from `membership.role` moving inside it. Every value here is fake. This repository is public.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. Cache keyed by `event.workspaceId` instead of the actor id. → "answers as before" fails (one email for all).
 *  2. Actor read moved above the chat homes `continue`. → "reads each actor once" fails (the homes-only actor is read).
 *  3. Cache dropped (`db.get` every row). → "reads each actor once" fails (gets equal the per-row count).
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { MEMBER_VISIBLE_DETAIL_ACTIONS, eventRows } from "../functions/audit";
import { CHAT_HOMES_CLIENT_ID, touchesChatHomes } from "../functions/lib/nodes/sealedChats";
import type { WorkspaceRole } from "../functions/lib/workspaceAuth";
import { addMember, asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

/** The rows as `listEvents` built them before actors were read once per call. */
async function previousRows(db: QueryCtx["db"], events: Doc<"auditEvents">[], userId: Id<"users">, role: WorkspaceRole) {
  const readsEveryDetail = role === "owner";
  const everyPath = role === "owner";
  const rows = [];
  for (const event of events) {
    const aboutHomes = (event.paths ?? []).some(touchesChatHomes) || event.actorClientId === CHAT_HOMES_CLIENT_ID;
    if (aboutHomes && event.actorUserId !== userId) continue;
    const actor =
      event.actorUserId === undefined
        ? null
        : await db.get(event.actorUserId);
    const pathsWithheld =
      !everyPath &&
      !(event.actorUserId !== undefined && event.actorUserId === userId);
    rows.push({
      eventId: event._id,
      actorUserId: event.actorUserId,
      actorEmail: actor?.email,
      actorClientId: event.actorUserId === userId ? event.actorClientId : undefined,
      action: event.action,
      paths: pathsWithheld ? [] : event.paths,
      pathsWithheld,
      at: event.at,
      details:
        readsEveryDetail || MEMBER_VISIBLE_DETAIL_ACTIONS.has(event.action)
          ? event.details
          : undefined,
    });
  }
  return rows;
}

/** `db` with every `get` recorded by the id it asked for. */
function countingGets(db: QueryCtx["db"]): { db: QueryCtx["db"]; gets: string[] } {
  const gets: string[] = [];
  const wrapped = new Proxy(db, {
    get(target, key) {
      if (key === "get") {
        return async (...args: unknown[]) => {
          gets.push(String(args[args.length - 1]));
          return await (target.get as (...a: unknown[]) => Promise<unknown>)(...args);
        };
      }
      return Reflect.get(target, key);
    },
  });
  return { db: wrapped as QueryCtx["db"], gets };
}

const LIMIT = 200;

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const editor = await createUser(t, "editor@example.invalid");
  const member = await createUser(t, "member@example.invalid");
  // Acts only on chat homes rows, so a reader who is not them must never read their user document.
  const homesOnly = await createUser(t, "homes@example.invalid");
  const gone = await createUser(t, "gone@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas", { kind: "shared" });
  await addMember(t, workspaceId, editor, "editor", owner);
  await addMember(t, workspaceId, member, "member", owner);
  await addMember(t, workspaceId, homesOnly, "member", owner);

  let at = Date.now();
  await t.run(async (ctx) => {
    const add = (event: Omit<Doc<"auditEvents">, "_id" | "_creationTime" | "workspaceId" | "at">) =>
      ctx.db.insert("auditEvents", { workspaceId, at: (at += 1), ...event });
    for (let i = 0; i < 20; i += 1) {
      for (const actor of [owner, editor, member]) {
        await add({ actorUserId: actor, action: "file.write", paths: [`1-projects/n-${i}.md`], details: { conflictCheck: true } });
        await add({ actorUserId: actor, actorClientId: "client_a", action: "visibility.note", paths: [`2-areas/v-${i}.md`], details: { visibility: "team", exception: true } });
      }
    }
    await add({ actorUserId: gone, action: "file.create", paths: ["1-projects/gone.md"], details: { recoverable: false } });
    await add({ action: "file.create", paths: ["0-inbox/mail.md"] });
    await add({ action: "member.joined", paths: [] });
    // Chat homes rows: by path, and by the homes' own client with no path.
    await add({ actorUserId: homesOnly, action: "file.write", paths: ["tex/groups/orbit-lamp/about-us.md"] });
    await add({ actorUserId: homesOnly, actorClientId: CHAT_HOMES_CLIENT_ID, action: "visibility.folder", paths: [] });
    await add({ actorUserId: editor, action: "file.write", paths: ["tex/groups/orbit-lamp/x.md"] });
    await add({ actorUserId: owner, actorClientId: CHAT_HOMES_CLIENT_ID, action: "visibility.folder", paths: [], details: { visibility: "private" } });
    await add({ actorUserId: gone, action: "file.write", paths: ["1-projects/gone-2.md", "3-resources/r.md"] });
    await ctx.db.delete(gone);
  });
  return { t, workspaceId, owner, editor, member, homesOnly, gone };
}

type World = Awaited<ReturnType<typeof world>>;

const VIEWERS = [
  ["owner", "owner"],
  ["editor", "editor"],
  ["member", "member"],
] as const;

/** For one reader: the events, both answers built from the same snapshot, and the gets each made. */
async function both(w: World, viewer: Id<"users">, role: WorkspaceRole) {
  return await w.t.run(async (raw) => {
    const db = raw.db as unknown as QueryCtx["db"];
    const events = await db
      .query("auditEvents")
      .withIndex("by_workspace_at", (q) => q.eq("workspaceId", w.workspaceId))
      .order("desc")
      .take(LIMIT);
    const before = countingGets(db);
    const old = await previousRows(before.db, events, viewer, role);
    const after = countingGets(db);
    const now = await eventRows(after.db, events, viewer, role);
    const kept = events.filter(
      (e) => !(((e.paths ?? []).some(touchesChatHomes) || e.actorClientId === CHAT_HOMES_CLIENT_ID) && e.actorUserId !== viewer),
    );
    return { events, old, now, oldGets: before.gets, newGets: after.gets, kept };
  });
}

describe("audit.listEvents reads each actor once per call", () => {
  for (const [name, role] of VIEWERS) {
    test(`answers as before, for the ${name}`, async () => {
      const w = await world();
      const viewer = w[name];
      const { old, now } = await both(w, viewer, role);
      expect(now).toEqual(old);

      // And the query itself, through the real auth and membership check, gives the same answer.
      const served = await asUser(w.t, viewer).query(api.functions.audit.listEvents, { workspaceId: w.workspaceId, limit: LIMIT });
      expect(served).toEqual(old);

      // The fixture reaches what it means to: a deleted actor, a row with no actor, a skipped homes row.
      const goneRows = old.filter((row) => row.actorUserId === w.gone);
      expect(goneRows.length).toBe(2);
      for (const row of goneRows) expect(row.actorEmail).toBeUndefined();
      expect(old.some((row) => row.actorUserId === undefined)).toBe(true);
      expect(old.some((row) => row.actorUserId === w.homesOnly)).toBe(false);
      expect(old.find((row) => row.actorUserId === w.editor)?.actorEmail).toBe("editor@example.invalid");
    });

    test(`reads each actor once, and never a skipped row's, for the ${name}`, async () => {
      const w = await world();
      const viewer = w[name];
      const { oldGets, newGets, kept } = await both(w, viewer, role);
      const withActor = kept.filter((e) => e.actorUserId !== undefined);
      const distinct = new Set(withActor.map((e) => String(e.actorUserId)));

      expect(oldGets.length).toBe(withActor.length);
      expect(newGets.length).toBe(distinct.size);
      expect(new Set(newGets)).toEqual(distinct);
      expect(newGets).not.toContain(String(w.homesOnly));
      // owner, editor, member and the deleted actor.
      expect(distinct.size).toBe(4);
      expect(withActor.length).toBeGreaterThan(120);
    });
  }
});
