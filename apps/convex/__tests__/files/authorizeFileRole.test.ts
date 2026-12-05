/**
 * `authorizeFileAccess` and `listFolder` read fewer rows and answer exactly as before (Convex overage cut, PR 1c
 * part 1; the Dec 2 usage read put `files.authorizeFileAccess` at 9.00 GB and `nodesListing.listFolder` at 9.18 GB
 * of database I/O in one cycle).
 *
 * What changed, each held here against the code as it stood before (main at da7a60443), kept verbatim below:
 *
 *  - `resolveFileRole` is the role check alone; `resolveFileAccess` is it and then the names. A caller that reads only
 *    the role or the scope asks `authorizeFileRole` and reads none of the names (the access rows, groups, handles,
 *    addresses). Every role, every refusal, the pinned reader and a member writing through an edit grant answer the
 *    same through both, and the same as before.
 *  - `grantedNamesFor` takes the membership row its caller just read rather than reading it again, gathers only the
 *    handles (not the addresses and numbers it dropped), and proves the caller's addresses only when a row grants an
 *    address.
 *  - `listFolder` checks the role, then whether the tree serves, then reads the names: an unserved listing reads no
 *    names. A stranger is still refused whether or not the tree serves.
 *  - The workspace's `nodeTrees` row is read once per query (`treeRowOf`), not once per row lookup.
 *
 * Every value is fake. This repository is public.
 *
 * ## Sabotage record
 *
 * Applied, this file run, named test observed failing, reverted.
 *
 *  1. `resolveFileRole` skips `requireWorkspaceAccess` for `minimum: "member"` (answers `member` to anyone). →
 *     "every role answers as before" fails (the stranger and the removed member are let in).
 *  2. `namesFor` answers `[]` for a member let in by their membership (names dropped for a caller that needs them). →
 *     "every role answers as before" and "a listing answers as before" fail (Kola's address and group grants vanish).
 *  3. `grantedNamesFor` trusts a handed-in membership without checking whose it is. → "a membership of another
 *     workspace grants nothing" fails.
 *  4. `grantedNamesFor` never proves addresses (`emails` always `[]`). → "every role answers as before" fails.
 *  5. `blendedSearch` switched back to `authorizeFileAccess` → "role-only callers ask the narrow query" fails.
 *  6. `resolveFileRole` skips the pin check. → "a pin reader ... answer as before" fails (Sayo is refused).
 *  7. `treeRowOf` reads afresh in a query too. → "a listing reads the tree's row once" fails (one listing read it
 *     fourteen times before this change).
 */

import { describe, expect, test } from "vitest";
import { ConvexError } from "convex/values";
import { PINNED_CONTEXT_ROLE } from "@context/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { clearanceOf } from "../../functions/lib/clearance";
import { namesFor, personalNameFor, resolveFileAccess, resolveFileRole, scopeForRole } from "../../functions/lib/filesFns/access";
import { memberMayWrite, type MemberWrite } from "../../functions/lib/filesFns/memberWrite";
import { grantedNamesFor } from "../../functions/lib/grantedNames";
import { identifiersForUser, resolveAddressedUser } from "../../functions/lib/identities";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { listFolderFromNodes, treeServesNow } from "../../functions/lib/nodes/listing";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { accessNamesFor } from "../../functions/lib/nodes/rowAccess";
import { setAccessRow, type GranteeInput } from "../../functions/lib/nodes/setAccess";
import { pinReaderNames } from "../../functions/lib/pinnedReaders";
import { ownedConfirmedEmailsOf } from "../../functions/lib/signInEmails";
import { requireWorkspaceAccess, requireWorkspaceRole } from "../../functions/lib/workspaceAuth";
import { addMember, asUser, createUser, createWorkspace, seedTreeRows, setupTest, type TestConvex } from "../fixtures.helpers";
import { countingReader, total } from "../nodes/readCounter.helpers";
import { migrate, pinnedWorld } from "../pinnedReaders.helpers";

type Minimum = "member" | "editor" | "owner";
type Args = { actorUserId: Id<"users">; workspaceId: Id<"workspaces">; minimum: Minimum; memberWrite?: MemberWrite };

/* ------------------------------ the code before this change, verbatim ------------------------------ */

async function previousGrantedNamesFor(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<string[]> {
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId))
    .unique();
  if (membership === null) return [];
  const names = new Set<string>();
  const groupIds: Id<"workspaceGroups">[] = [];
  const groupRows = await ctx.db
    .query("workspaceGroupMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(100);
  for (const row of groupRows) {
    if (row.workspaceId !== workspaceId) continue;
    const group = await ctx.db.get(row.groupId);
    if (group === null || group.workspaceId !== workspaceId) continue;
    names.add(group.name);
    groupIds.push(group._id);
  }
  for (const identifier of await identifiersForUser(ctx, userId)) {
    if (identifier.kind !== "name") continue;
    const owner = await resolveAddressedUser(ctx, identifier);
    if (owner !== userId) continue;
    names.add(identifier.value);
  }
  const emails = await ownedConfirmedEmailsOf(ctx, userId);
  for (const name of accessNamesFor({ userId, groupIds, emails, member: true, account: true }, await accessRowsOf(ctx, workspaceId))) {
    names.add(name.slice(1));
  }
  return [...names];
}

async function previousResolveFileAccess(ctx: QueryCtx, args: Args) {
  if (
    args.minimum === "editor" &&
    args.memberWrite !== undefined &&
    (await memberMayWrite(ctx, args.workspaceId, args.actorUserId, args.memberWrite))
  ) {
    return {
      role: "member" as const,
      scope: scopeForRole("member"),
      grantedNames: await previousGrantedNamesFor(ctx, args.workspaceId, args.actorUserId),
      actorName: await personalNameFor(ctx, args.actorUserId),
    };
  }
  if (args.minimum === "member") {
    const pinned = await pinReaderNames(ctx, args.workspaceId, args.actorUserId);
    if (pinned !== null) {
      return { role: PINNED_CONTEXT_ROLE, scope: scopeForRole(PINNED_CONTEXT_ROLE), grantedNames: pinned, actorName: null };
    }
  }
  const access =
    args.minimum === "member"
      ? await requireWorkspaceAccess(ctx, args.workspaceId, args.actorUserId)
      : await requireWorkspaceRole(ctx, args.workspaceId, args.actorUserId, args.minimum);
  return {
    role: access.membership.role,
    scope: scopeForRole(access.membership.role),
    grantedNames: await previousGrantedNamesFor(ctx, args.workspaceId, args.actorUserId),
    actorName: args.minimum === "member" ? null : await personalNameFor(ctx, args.actorUserId),
  };
}

async function previousListFolder(ctx: QueryCtx, actorUserId: Id<"users">, workspaceId: Id<"workspaces">, path: string) {
  const { scope, grantedNames } = await previousResolveFileAccess(ctx, { actorUserId, workspaceId, minimum: "member" });
  if (!(await treeServesNow(ctx.db, workspaceId))) return null;
  const listing = await listFolderFromNodes(ctx, workspaceId, path, clearanceOf(scope, grantedNames));
  return { kind: "listing" as const, ...listing };
}

/** The listing as `nodesListing.listFolder` now answers it, body for body. */
async function currentListFolder(ctx: QueryCtx, actorUserId: Id<"users">, workspaceId: Id<"workspaces">, path: string) {
  const access = { actorUserId, workspaceId, minimum: "member" as const };
  const { scope, admission } = await resolveFileRole(ctx, access);
  if (!(await treeServesNow(ctx.db, workspaceId))) return null;
  const grantedNames = await namesFor(ctx, access, admission);
  const listing = await listFolderFromNodes(ctx, workspaceId, path, clearanceOf(scope, grantedNames));
  return { kind: "listing" as const, ...listing };
}

/* ------------------------------------------- the world ------------------------------------------- */

const PLAN = "1-projects/plan.md";
const OPEN = "1-projects/open.md";
const SHARED = "2-areas/shared.md";
/** Granted to Kola's added address alone, so only that address reaches it. */
const MAILED = "2-areas/mailed.md";
const KOLA_WORK = "kola.work@example.test";

interface World {
  t: TestConvex;
  ws: Id<"workspaces">;
  other: Id<"workspaces">;
  owner: Id<"users">;
  editor: Id<"users">;
  kola: Id<"users">;
  bob: Id<"users">;
  eve: Id<"users">;
  dan: Id<"users">;
  stranger: Id<"users">;
  leads: Id<"workspaceGroups">;
}

async function setRow(t: TestConvex, ws: Id<"workspaces">, owner: Id<"users">, path: string, base: "private" | "team", grantees: GranteeInput[] = []) {
  const result = await t.run(async (ctx) =>
    await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: ws, path, base, grantees, actor: { userId: owner, role: "owner" } }),
  );
  if (!result.ok) throw new Error(`setAccessRow refused ${path}: ${result.code}`);
}

/**
 * Acme, a shared workspace in rows mode: an owner and an editor; Kola, a member with an added address, a phone and a
 * group, granted by address and through the group; Bob, a plain member; Eve, a member whose grant was revoked; Dan,
 * removed; and a stranger. Everybody but the stranger has a personal workspace, so every handle is a real one.
 */
async function world(): Promise<World> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.test");
  const editor = await createUser(t, "editor@example.test");
  const kola = await createUser(t, "kola@example.test");
  const bob = await createUser(t, "bob@example.test");
  const eve = await createUser(t, "eve@example.test");
  const dan = await createUser(t, "dan@example.test");
  const stranger = await createUser(t, "stranger@example.test");
  for (const [user, slug] of [[owner, "own"], [editor, "edi"], [kola, "kola"], [bob, "bob"], [eve, "eve"], [dan, "dan"]] as const) {
    await createWorkspace(t, user, slug);
  }
  const ws = await createWorkspace(t, owner, "acme", { kind: "shared", displayName: "Acme" });
  const other = await createWorkspace(t, owner, "globex", { kind: "shared", displayName: "Globex" });
  for (const [user, role] of [[editor, "editor"], [kola, "member"], [bob, "member"], [eve, "member"], [dan, "member"]] as const) {
    await addMember(t, ws, user, role, owner);
  }
  await addMember(t, other, kola, "member", owner);
  const leads = await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("signInEmails", { userId: kola, email: KOLA_WORK, addedAt: now });
    await ctx.db.insert("phoneLinks", { userId: kola, phone: "+15550000001", linkedAt: now } as never);
    const group = await ctx.db.insert("workspaceGroups", { workspaceId: ws, name: "leads", createdBy: owner, createdAt: now } as never);
    await ctx.db.insert("workspaceGroupMembers", { groupId: group, workspaceId: ws, userId: kola, addedBy: owner, addedAt: now } as never);
    await ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 });
    return group;
  });
  await seedTreeRows(t, ws, ["1-projects/", PLAN, OPEN, "2-areas/", SHARED, MAILED, "index.md"]);
  await setRow(t, ws, owner, "1-projects", "team");
  await setRow(t, ws, owner, PLAN, "private", [
    { kind: "email", email: KOLA_WORK, role: "view" },
    { kind: "group", groupId: leads, role: "edit" },
    { kind: "user", userId: eve, role: "view" },
  ]);
  await setRow(t, ws, owner, "2-areas", "private");
  await setRow(t, ws, owner, SHARED, "private", [{ kind: "members", role: "view" }]);
  await setRow(t, ws, owner, MAILED, "private", [{ kind: "email", email: KOLA_WORK, role: "view" }]);
  // Eve's grant revoked, Dan removed: both after the fact, as the product does it.
  await setRow(t, ws, owner, PLAN, "private", [
    { kind: "email", email: KOLA_WORK, role: "view" },
    { kind: "group", groupId: leads, role: "edit" },
  ]);
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", ws).eq("userId", dan))
      .unique();
    await ctx.db.delete(row!._id);
  });
  return { t, ws, other, owner, editor, kola, bob, eve, dan, stranger, leads };
}

/** A call's answer, or the refusal it threw as a client would see it. */
async function outcome<T>(run: () => Promise<T>): Promise<{ ok: T } | { refused: unknown }> {
  try {
    return { ok: await run() };
  } catch (error) {
    return { refused: error instanceof ConvexError ? error.data : String(error) };
  }
}

const MINIMUMS: Minimum[] = ["member", "editor", "owner"];

/* --------------------------------------------- tests --------------------------------------------- */

describe("authorizeFileAccess answers as before", () => {
  test("every role answers as before, at every minimum, and the role-only query agrees on role and scope", async () => {
    const w = await world();
    const people = { owner: w.owner, editor: w.editor, kola: w.kola, bob: w.bob, eve: w.eve, dan: w.dan, stranger: w.stranger };
    let compared = 0;
    for (const [who, actorUserId] of Object.entries(people)) {
      for (const minimum of MINIMUMS) {
        const args = { actorUserId, workspaceId: w.ws, minimum };
        const before = await w.t.run(async (ctx) => await outcome(() => previousResolveFileAccess(ctx, args)));
        const now = await outcome(() => w.t.query(internal.functions.files.authorizeFileAccess, args));
        expect(now, `${who} at ${minimum}`).toEqual(before);
        const role = await outcome(() => w.t.query(internal.functions.files.authorizeFileRole, args));
        if ("ok" in before) expect(role, `${who} at ${minimum}, role only`).toEqual({ ok: { role: before.ok.role, scope: before.ok.scope } });
        else expect(role, `${who} at ${minimum}, role only`).toEqual(before);
        compared += 1;
      }
    }
    expect(compared).toBe(21);
  });

  test("the cases the comparison covers are the ones it claims: scopes, names, refusals", async () => {
    const w = await world();
    const ask = (actorUserId: Id<"users">, minimum: Minimum = "member") =>
      outcome(() => w.t.query(internal.functions.files.authorizeFileAccess, { actorUserId, workspaceId: w.ws, minimum }));
    const owner = (await ask(w.owner, "owner")) as { ok: { scope: string; actorName: string | null } };
    expect(owner.ok).toMatchObject({ scope: "private", actorName: "@own" });
    expect(await ask(w.editor)).toMatchObject({ ok: { role: "editor", scope: "team" } });
    const planToken = await w.t.run(async (ctx) => {
      const row = await nodeAt(ctx.db, w.ws, PLAN);
      return row!.noteId ?? row!._id;
    });
    const kola = (await ask(w.kola)) as { ok: { grantedNames: string[] } };
    // The group's name, Kola's own handle, the address grant's view name and the group's edit name.
    expect(kola.ok.grantedNames).toEqual(expect.arrayContaining(["leads", "kola", `#${planToken}`]));
    const eve = (await ask(w.eve)) as { ok: { grantedNames: string[] } };
    expect(eve.ok.grantedNames).not.toContain(`#${planToken}`);
    expect(await ask(w.dan)).toEqual({ refused: expect.objectContaining({ code: "WORKSPACE_NOT_FOUND" }) });
    expect(await ask(w.stranger)).toEqual({ refused: expect.objectContaining({ code: "WORKSPACE_NOT_FOUND" }) });
    expect(await ask(w.bob, "editor")).toEqual({ refused: expect.objectContaining({ code: "INSUFFICIENT_ROLE" }) });
  });

  test("a member writing through an edit grant answers as before, and a member without one is refused as before", async () => {
    const w = await world();
    for (const actorUserId of [w.kola, w.bob, w.stranger]) {
      const args = { actorUserId, workspaceId: w.ws, minimum: "editor" as const, memberWrite: { path: PLAN, formBlocks: false } };
      const before = await w.t.run(async (ctx) => await outcome(() => previousResolveFileAccess(ctx, args)));
      const now = await outcome(() => w.t.query(internal.functions.files.authorizeFileAccess, args));
      expect(now).toEqual(before);
      const role = await w.t.run(async (ctx) => await outcome(() => resolveFileRole(ctx, args)));
      if ("ok" in before) expect(role).toMatchObject({ ok: { role: before.ok.role, scope: before.ok.scope } });
      else expect(role).toEqual(before);
    }
    const kola = await w.t.query(internal.functions.files.authorizeFileAccess, {
      actorUserId: w.kola,
      workspaceId: w.ws,
      minimum: "editor",
      memberWrite: { path: PLAN, formBlocks: false },
    });
    expect(kola).toMatchObject({ role: "member", scope: "team", actorName: "@kola" });
  });

  test("a pin reader, a real member and the owner of the pinned workspace answer as before, before and after the migration", async () => {
    const w = await pinnedWorld();
    const outsider = await createUser(w.t, "outsider@example.invalid");
    for (const phase of ["before", "after"] as const) {
      if (phase === "after") await migrate(w);
      for (const actorUserId of [w.sayo, w.mel, w.staff, outsider]) {
        for (const minimum of MINIMUMS) {
          const args = { actorUserId, workspaceId: w.pinned, minimum };
          const before = await w.t.run(async (ctx) => await outcome(() => previousResolveFileAccess(ctx, args)));
          const now = await outcome(() => w.t.query(internal.functions.files.authorizeFileAccess, args));
          expect(now, `${phase}, ${minimum}`).toEqual(before);
          const role = await outcome(() => w.t.query(internal.functions.files.authorizeFileRole, args));
          if ("ok" in before) expect(role).toEqual({ ok: { role: before.ok.role, scope: before.ok.scope } });
          else expect(role).toEqual(before);
        }
      }
    }
    // The pin reader is let in at `member`, as a guest, once the migration has run; refused a write as before.
    const sayo = await w.t.query(internal.functions.files.authorizeFileAccess, { actorUserId: w.sayo, workspaceId: w.pinned, minimum: "member" });
    expect(sayo).toMatchObject({ role: PINNED_CONTEXT_ROLE, scope: "team", actorName: null });
    expect(sayo.grantedNames.length).toBeGreaterThan(0);
    await expect(
      w.t.query(internal.functions.files.authorizeFileRole, { actorUserId: w.sayo, workspaceId: w.pinned, minimum: "editor" }),
    ).rejects.toThrow();
  });

  test("a membership of another workspace grants nothing when handed in", async () => {
    const w = await world();
    const names = await w.t.run(async (ctx) => {
      const elsewhere = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", w.other).eq("userId", w.kola))
        .unique();
      // Bob's membership of Acme, handed in for Kola, and Kola's of Globex, handed in for Acme: neither is theirs here.
      const bobs = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", w.ws).eq("userId", w.bob))
        .unique();
      return [
        await grantedNamesFor(ctx, w.ws, w.dan, elsewhere as Doc<"workspaceMembers">),
        await grantedNamesFor(ctx, w.ws, w.dan, bobs as Doc<"workspaceMembers">),
      ];
    });
    expect(names).toEqual([[], []]);
  });
});

describe("listFolder answers as before", () => {
  test("a listing answers as before for every reader, and a stranger and a removed member are refused", async () => {
    const w = await world();
    for (const actorUserId of [w.owner, w.editor, w.kola, w.bob, w.eve, w.dan, w.stranger]) {
      for (const path of ["", "1-projects", "2-areas"]) {
        const before = await w.t.run(async (ctx) => await outcome(() => previousListFolder(ctx, actorUserId, w.ws, path)));
        const now = await outcome(() => asUser(w.t, actorUserId).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path }));
        expect(now, path).toEqual(before);
      }
    }
    const kola = await asUser(w.t, w.kola).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "1-projects" });
    expect(kola?.entries.map((entry) => entry.path).sort()).toEqual([OPEN, PLAN]);
    const bob = await asUser(w.t, w.bob).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "1-projects" });
    expect(bob?.entries.map((entry) => entry.path)).toEqual([OPEN]);
  });

  test("while the tree does not serve: a member gets null without reading names, a stranger is still refused", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const tree = await ctx.db.query("nodeTrees").withIndex("by_workspace", (q) => q.eq("workspaceId", w.ws)).unique();
      await ctx.db.patch(tree!._id, { status: "filling" });
    });
    expect(await asUser(w.t, w.kola).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "" })).toBeNull();
    await expect(asUser(w.t, w.stranger).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "" })).rejects.toThrow();
    const reads = await w.t.run(async (ctx) => {
      const { db, reads } = countingReader(ctx.db);
      expect(await currentListFolder({ ...ctx, db } as QueryCtx, w.kola, w.ws, "")).toBeNull();
      return reads;
    });
    expect(reads.calls.nodeAccessState ?? 0).toBe(0);
    expect(reads.calls.workspaceGroupMembers ?? 0).toBe(0);
  });
});

describe("fewer reads", () => {
  /** A bigger workspace: many rows with a setting, so the access state is the size it is in a real one. */
  async function bigWorld() {
    const w = await world();
    const paths = Array.from({ length: 60 }, (_, i) => `3-resources/note-${String(i).padStart(2, "0")}.md`);
    await seedTreeRows(w.t, w.ws, ["3-resources/", ...paths]);
    for (const path of paths) await setRow(w.t, w.ws, w.owner, path, "private", [{ kind: "user", userId: w.bob, role: "view" }]);
    return w;
  }

  async function count<T>(w: World, run: (ctx: QueryCtx) => Promise<T>) {
    return await w.t.run(async (ctx) => {
      const { db, reads } = countingReader(ctx.db);
      await run({ ...ctx, db } as QueryCtx);
      return reads;
    });
  }

  test("the role-only path reads none of the names, and a fraction of the bytes", async () => {
    const w = await bigWorld();
    for (const minimum of MINIMUMS) {
      const args = { actorUserId: w.owner, workspaceId: w.ws, minimum };
      const before = await count(w, (ctx) => previousResolveFileAccess(ctx, args));
      const role = await count(w, (ctx) => resolveFileRole(ctx, args));
      for (const table of ["nodeAccessState", "workspaceGroupMembers", "signInEmails", "phoneLinks", "names"]) {
        expect(role.calls[table] ?? 0, `${minimum}: ${table}`).toBe(0);
      }
      expect(role.bytes, minimum).toBeLessThan(before.bytes * 0.2);
    }
  });

  test("the full path reads fewer rows than before, and no address or number it would drop", async () => {
    const w = await bigWorld();
    for (const actorUserId of [w.owner, w.kola, w.bob]) {
      const args = { actorUserId, workspaceId: w.ws, minimum: "member" as const };
      const before = await count(w, (ctx) => previousResolveFileAccess(ctx, args));
      const now = await count(w, (ctx) => resolveFileAccess(ctx, args));
      expect(total(now.calls)).toBeLessThan(total(before.calls));
      expect(now.bytes).toBeLessThan(before.bytes);
      expect(now.calls.phoneLinks ?? 0).toBe(0);
      // One membership read for this workspace: `requireWorkspaceAccess`'s, handed on to the names.
      expect(now.calls.workspaceMembers).toBeLessThan(before.calls.workspaceMembers);
    }
    // Addresses are proved only where a row grants one: Acme has one, so Kola's are read; a world with none reads none.
    const kola = await count(w, (ctx) => resolveFileAccess(ctx, { actorUserId: w.kola, workspaceId: w.ws, minimum: "member" }));
    expect(kola.calls.signInEmails ?? 0).toBeGreaterThan(0);
    await setRow(w.t, w.ws, w.owner, PLAN, "private", [{ kind: "group", groupId: w.leads, role: "edit" }]);
    await setRow(w.t, w.ws, w.owner, MAILED, "private");
    const none = await count(w, (ctx) => resolveFileAccess(ctx, { actorUserId: w.kola, workspaceId: w.ws, minimum: "member" }));
    expect(none.calls.signInEmails ?? 0).toBe(0);
  });

  test("a listing reads the tree's row once and fewer bytes than before", async () => {
    const w = await bigWorld();
    for (const actorUserId of [w.owner, w.kola]) {
      for (const path of ["", "1-projects", "3-resources"]) {
        const before = await count(w, (ctx) => previousListFolder(ctx, actorUserId, w.ws, path));
        const now = await count(w, (ctx) => currentListFolder(ctx, actorUserId, w.ws, path));
        expect(now.calls.nodeTrees ?? 0, path).toBeLessThanOrEqual(1);
        expect(now.bytes, path).toBeLessThan(before.bytes);
      }
    }
  });
});

describe("callers", () => {
  const functionsDir = join(__dirname, "..", "..", "functions");
  const read = (path: string) => readFileSync(join(functionsDir, path), "utf8");

  test("role-only callers ask the narrow query", () => {
    const narrow: Record<string, number> = {
      "obsidianPlugins.ts": 7,
      "texLedgerExport.ts": 1,
      "oldCopies.ts": 2,
      "messagesExport.ts": 3,
      "emoji.ts": 1,
      "shares.ts": 1,
      "lib/filesFns/storageLayout.ts": 1,
      "lib/websites/publish.ts": 1,
      "lib/filesFns/visibility.ts": 2,
      "lib/filesFns/search.ts": 1,
    };
    for (const [path, calls] of Object.entries(narrow)) {
      expect(read(path).split("internal.functions.files.authorizeFileRole").length - 1, path).toBe(calls);
    }
    // In blended search the per-context tier is the only thing read, and it is read through the narrow query.
    expect(read("lib/filesFns/search.ts")).toMatch(/const \{ scope: tier \} = await ctx\.runQuery\(\s*internal\.functions\.files\.authorizeFileRole/);
  });

  test("no caller of the narrow query reads a name off it", () => {
    const files = [
      "obsidianPlugins.ts", "texLedgerExport.ts", "oldCopies.ts", "messagesExport.ts", "emoji.ts", "shares.ts",
      "lib/filesFns/storageLayout.ts", "lib/websites/publish.ts", "lib/filesFns/visibility.ts", "lib/filesFns/search.ts",
    ];
    for (const path of files) {
      const source = read(path);
      let at = source.indexOf("authorizeFileRole");
      while (at >= 0) {
        // The statement the call is in: from the line it starts on to the end of its argument object.
        const start = source.lastIndexOf("\n", source.lastIndexOf("await", at));
        const end = source.indexOf("});", at);
        const statement = source.slice(start, end);
        expect(statement, path).not.toMatch(/grantedNames|actorName/);
        at = source.indexOf("authorizeFileRole", at + 1);
      }
    }
  });
});
