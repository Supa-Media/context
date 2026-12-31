/**
 * People an AI client adds to a note's list, once the person said yes (`nodesAccess.addGrantees`, the gateway's
 * `addGrantees` op). The gateway's egress gate decides whether the call may run at all; these pin what it does
 * when it runs.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - replace the list instead of adding (drop the held grants from the merge): "the people already named stay" fails;
 *  - let an editor's grant through: "an editor cannot name anybody" fails;
 *  - drop the `members` case from `granteeInputOf` (`setAccess.ts`): "a members grant stays" fails.
 */

import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { asUser, createWorkspace } from "../fixtures.helpers";
import { noteIdOf, PLAN, PLAN_MARKER, readByNoteId, setListFor, world, attachEmail } from "./outsider.helpers";
import { nodeAt as treeNodeAt } from "../../functions/lib/nodes/paths";

vi.setConfig({ testTimeout: 30_000 });

async function grantsOn(w: Awaited<ReturnType<typeof world>>, path: string) {
  return await w.t.run(async (ctx) => {
    const node = await treeNodeAt(ctx.db, w.ws, path);
    return await ctx.db
      .query("nodeAccess")
      .withIndex("by_node", (q) => q.eq("nodeId", node!._id))
      .collect();
  });
}

describe("an AI client adds people to one note, after the person's yes", () => {
  test("an outsider named by email can then read the note, and the people already named stay", async () => {
    const w = await world();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.bob, role: "edit" }]);
    await attachEmail(w.t, w.kola, "kola.work@example.invalid");

    const answer = await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [{ email: "Kola.Work@example.invalid", role: "view" }],
      actor: { userId: w.owner, role: "owner" },
    });

    expect(answer.ok).toBe(true);
    const grants = await grantsOn(w, PLAN);
    expect(grants.map((grant) => [grant.granteeKind, grant.granteeUserId ?? grant.granteeEmail, grant.role]).sort()).toEqual(
      [
        ["email", "kola.work@example.invalid", "view"],
        ["user", w.bob, "edit"],
      ].sort(),
    );
    expect(JSON.stringify(await readByNoteId(w, w.kola, await noteIdOf(w, PLAN)))).toContain(PLAN_MARKER);
  });

  test("a members grant stays when somebody is added", async () => {
    const w = await world();
    await setListFor(w, PLAN, [{ kind: "members", role: "view" }]);
    await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [{ email: "x@example.invalid", role: "view" }],
      actor: { userId: w.owner, role: "owner" },
    });
    expect((await grantsOn(w, PLAN)).map((grant) => grant.granteeKind).sort()).toEqual(["email", "members"]);
  });

  test("naming somebody already on the list changes their role and adds no second grant", async () => {
    const w = await world();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.bob, role: "view" }]);
    await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [{ email: "x@example.invalid", role: "view" }],
      actor: { userId: w.owner, role: "owner" },
    });
    await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [{ email: "X@example.invalid", role: "edit" }],
      actor: { userId: w.owner, role: "owner" },
    });
    const emails = (await grantsOn(w, PLAN)).filter((grant) => grant.granteeKind === "email");
    expect(emails.map((grant) => grant.role)).toEqual(["edit"]);
  });

  test("an editor cannot name anybody, and nothing is written", async () => {
    const w = await world();
    const answer = await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [{ email: "x@example.invalid", role: "view" }],
      actor: { userId: w.bob, role: "editor" },
    });
    expect(answer).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await grantsOn(w, PLAN)).toHaveLength(0);
  });

  test("one name that resolves to nobody refuses the whole call, with the one refusal", async () => {
    const w = await world();
    const answer = await w.t.mutation(internal.functions.nodesAccess.addGrantees, {
      workspaceId: w.ws,
      path: PLAN,
      entries: [
        { email: "x@example.invalid", role: "view" },
        { handle: "@nobody-holds-this-name", role: "view" },
      ],
      actor: { userId: w.owner, role: "owner" },
    });
    expect(answer).toEqual({ ok: false, code: "GRANTEE_NOT_FOUND" });
    expect(await grantsOn(w, PLAN)).toHaveLength(0);
  });

  test("every way a name can fail gives one identical refusal, and nothing is written", async () => {
    const w = await world();
    const elsewhere = await createWorkspace(w.t, w.bob, "initech", { kind: "shared" });
    const { groupId } = await asUser(w.t, w.bob).mutation(api.functions.groups.createGroup, { workspaceId: elsewhere, label: "crew" });
    await w.t.run(async (ctx) => {
      const gone = await ctx.db.insert("users", { email: "gone@example.invalid", emailVerificationTime: 1 } as never);
      await ctx.db.insert("names", { name: "gone", kind: "user", userId: gone, claimedBy: gone, claimedAt: 1 });
      await ctx.db.delete(gone);
    });
    const answers = [];
    for (const entry of [
      { groupId },
      { handle: "@initech-crew" },
      { handle: "initech" },
      { handle: "@gone" },
      { groupId: "not-an-id" },
      { email: "not an email" },
      { email: "" },
    ]) {
      const entries = [{ ...entry, role: "view" as const }];
      answers.push(await w.t.mutation(internal.functions.nodesAccess.addGrantees, { workspaceId: w.ws, path: PLAN, entries, actor: { userId: w.owner, role: "owner" } }));
    }
    // Byte for byte the same, so an id or an address is no oracle.
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toEqual({ ok: false, code: "GRANTEE_NOT_FOUND" });
    expect(await grantsOn(w, PLAN)).toHaveLength(0);
  });
});
