/**
 * Pins and recents follow a move a workspace object made (`functions/linkRepairs.ts` `followPlaces`): in the order of the
 * moves, for each member who may see where it ended by the object's rules, and never by a grant Convex still holds
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps no copy").
 *
 * Sabotage, each confirmed to fail here: `byGrant` true ("an old grant"), judging each move's own end ("a private name in
 * between"), and passing no `gone` ("a move not told yet").
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { setAccessRow } from "../../functions/lib/nodes/setAccess";
import { addMember, createUser, drainScheduled } from "../fixtures.helpers";
import { movedWorld } from "./movedLinks.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const NOTES = { "projects/a/plan.md": "P\n", "projects/b/note.md": "N\n", "areas/z.md": "Z\n", "secret/keep.md": "S\n" };

async function world() {
  const w = await movedWorld(NOTES, { access: { areas: "team", secret: "private" } });
  const jon = await createUser(w.t, "jon@example.invalid");
  await addMember(w.t, w.workspaceId, jon, "member", w.owner);
  const pin = (userId: Id<"users">, path: string) =>
    w.t.run(async (ctx) => {
      await ctx.db.insert("placePins", { userId, workspaceId: w.workspaceId, kind: "note", path, order: 1, pinnedAt: 1 } as never);
      await ctx.db.insert("placeRecents", { userId, workspaceId: w.workspaceId, path, at: 1 } as never);
    });
  const places = (userId: Id<"users">) =>
    w.t.run(async (ctx) => [...(await ctx.db.query("placePins").collect()), ...(await ctx.db.query("placeRecents").collect())].filter((row) => row.userId === userId).map((row) => row.path));
  return { ...w, move: w.move, jon, pin, places, settle: () => drainScheduled(w.t), repair: w.repair,
    /** The queue's own turn half a minute on, for an entry that waited. */
    later: async () => { await drainScheduled(w.t); await w.repair(); await drainScheduled(w.t); } };
}

describe("pins and recents after a move in the object", () => {
  test("follow a note and a folder, for the owner and a member", async () => {
    const w = await world();
    await w.pin(w.owner, "projects/a/plan.md");
    await w.pin(w.jon, "projects/b/note.md");
    await w.move("projects/a/plan.md", "areas/plan.md");
    await w.move("projects/b", "areas/b");
    await w.settle();
    expect(await w.places(w.owner)).toEqual(["areas/plan.md", "areas/plan.md"]);
    expect(await w.places(w.jon)).toEqual(["areas/b/note.md", "areas/b/note.md"]);
  });

  test("several moves before the queue runs end where the note is, there and back too", async () => {
    const w = await world();
    await w.pin(w.jon, "projects/a/plan.md");
    await w.pin(w.owner, "projects/b/note.md");
    await w.move("projects/a/plan.md", "areas/one.md");
    await w.move("areas/one.md", "areas/two.md");
    await w.move("projects/b/note.md", "areas/note.md");
    await w.move("areas/note.md", "projects/b/note.md");
    await w.later();
    expect(await w.places(w.jon)).toEqual(["areas/two.md", "areas/two.md"]);
    expect(await w.places(w.owner)).toEqual(["projects/b/note.md", "projects/b/note.md"]);
  });

  test("a member is not told a private name in between, nor one where it ended", async () => {
    const w = await world();
    await w.pin(w.jon, "projects/a/plan.md");
    await w.move("projects/a/plan.md", "projects/a/hush.md");
    await w.move("projects/a/hush.md", "secret/plan.md");
    await w.later();
    expect(await w.places(w.jon)).toEqual(["projects/a/plan.md", "projects/a/plan.md"]);
  });

  test("an old grant in Convex's rows lets nobody follow a private note's new name", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("nodes").collect()).find((node) => node.path === "secret/keep.md")!;
      await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: w.workspaceId, path: row.path, base: "private", grantees: [{ kind: "user", userId: w.jon, role: "view" }], actor: { userId: w.owner, role: "owner" } } as never);
    });
    await w.push();
    await w.pin(w.jon, "secret/keep.md");
    await w.move("secret/keep.md", "secret/renamed.md");
    await w.settle();
    expect(await w.places(w.jon)).toEqual(["secret/keep.md", "secret/keep.md"]);
  });

  test("a move not told yet is waited for, and its place follows once it is", async () => {
    const w = await world();
    await w.pin(w.jon, "projects/a/plan.md");
    await w.move("projects/a/plan.md", "areas/one.md");
    await w.move("areas/one.md", "areas/two.md", { mirrored: false });
    await w.settle();
    expect(await w.places(w.jon)).toEqual(["projects/a/plan.md", "projects/a/plan.md"]);
    expect((await w.queue()).map(({ attempts, places }) => [attempts, places?.length])).toEqual([[0, 1]]);
    await w.mirror();
    await w.later();
    expect(await w.places(w.jon)).toEqual(["areas/two.md", "areas/two.md"]);
    expect(await w.queue()).toEqual([]);
  });

  test("one never told is given up on, and nobody follows to the name it left", async () => {
    const w = await world();
    await w.pin(w.jon, "projects/a/plan.md");
    await w.move("projects/a/plan.md", "areas/hush.md");
    await w.move("areas/hush.md", "secret/hush.md", { mirrored: false });
    await w.settle();
    await w.t.run(async (ctx) => {
      for (const entry of await ctx.db.query("linkRepairs").collect()) await ctx.db.patch(entry._id, { createdAt: Date.now() - 10 * 60 * 1000 });
    });
    await w.later();
    expect(await w.places(w.jon)).toEqual(["projects/a/plan.md", "projects/a/plan.md"]);
    // The links themselves still wait for the object, as they do for any change on its way.
    expect((await w.queue()).map(({ places }) => places)).toEqual([undefined]);
  });
});
