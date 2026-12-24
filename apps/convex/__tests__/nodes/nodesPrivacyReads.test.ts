/**
 * `nodesPrivacy.authority` reads the access rows once per call and the access version once, and answers exactly as
 * it did when it rendered the rows twice (three times for a guest) and read the version twice.
 *
 * `previousHeldFor` below is the computation as it stood before (main at a72f40be9), kept verbatim, so every case
 * compares the two answers whole, field by field and in order.
 *
 * Sabotage (each run once, each failed the equivalence cases):
 *  - render the etag's mirror for the audience asked instead of the member (`readerViewFor`): three equivalence
 *    cases fail (the guest and chat calls);
 *  - hand back the member's rules whatever the audience: the same three fail;
 *  - write `0` for the version in the etag (`privacyEtagAt`): the access-change case fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { heldFor } from "../../functions/nodesPrivacy";
import { accessVersionOf } from "../../functions/lib/nodes/accessRows";
import { chatRules } from "../../functions/lib/nodes/chatFolders";
import { privacyEtagOf, rulesForReaders } from "../../functions/lib/nodes/readerRules";
import type { Audience } from "../../functions/lib/nodes/rowAccess";
import { setupRules } from "../../functions/lib/texSetupRead";
import { ensureChatHome } from "../../functions/lib/textGroupHome";
import { createUser, createWorkspace } from "../fixtures.helpers";
import { pinnedWorld, setRow, PLAN, type PinnedWorld } from "../pinnedReaders.helpers";
import { renderedRules } from "../../functions/nodesPrivacy";
import { countingReader, total, type Reads } from "./readCounter.helpers";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/* ----------------------- the computation before this change, verbatim ----------------------- */

async function previousHeldFor(
  ctx: Parameters<typeof rulesForReaders>[0],
  workspaceId: Id<"workspaces">,
  audience: Audience,
  chatNames?: readonly string[],
  setupOnly = false,
) {
  const guest = await rulesForReaders(ctx, workspaceId, setupOnly ? "member" : chatNames === undefined ? audience : "guest");
  const chat = setupOnly || chatNames === undefined ? null : chatRules(guest, chatNames);
  const rendered = setupOnly ? setupRules(guest) : chat ?? guest;
  return {
    etag: await privacyEtagOf(ctx, workspaceId),
    folders: rendered.rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })),
    notes: [...rendered.overrides].map(([path, visibility]) => ({ path, visibility })),
    accessVersion: await accessVersionOf(ctx, workspaceId),
    ...(chat !== null ? { readOnly: chat.readOnly } : {}),
  };
}

/* ------------------------------------------ world ------------------------------------------ */

/**
 * The pinned workspace (`pinnedReaders.helpers.ts`): a team folder, private notes and folders with a `members` list
 * (a token for a guest, `team`-less), a private note, and a chat home sealed under `tex/groups`.
 */
async function world() {
  const w = await pinnedWorld();
  await setRow(w, "guides/private", "private");
  await w.t.run(async (ctx) => {
    const chat = await ctx.db.insert("textGroups", { groupKey: "e".repeat(64), lastSeenAt: 1 });
    await ensureChatHome(ctx as unknown as MutationCtx, (await ctx.db.get(chat))!, [w.tess], w.tess);
  });
  return w;
}

type Call = { audience: Audience; chatNames?: string[]; setupOnly?: true };

/** Both computations for one call, each with its reads, from one snapshot of the world. */
async function both(w: PinnedWorld, workspaceId: Id<"workspaces">, call: Call) {
  return await w.t.run(async (raw) => {
    const before = countingReader(raw.db);
    const old = await previousHeldFor({ ...raw, db: before.db } as unknown as QueryCtx, workspaceId, call.audience, call.chatNames, call.setupOnly === true);
    const after = countingReader(raw.db);
    const now = await heldFor({ ...raw, db: after.db } as unknown as QueryCtx, workspaceId, call.audience, call.chatNames, call.setupOnly === true);
    return { old, now, oldReads: before.reads, newReads: after.reads };
  });
}

/** The names a chat holds: the view tokens the guest's rules carry, one of them also with its edit name. */
async function chatNamesOf(w: PinnedWorld): Promise<string[]> {
  const guest = renderedRules(await w.t.query(internal.functions.nodesPrivacy.authority, { workspaceId: w.pinned, audience: "guest" }));
  const tokens = [...guest.folders.map((rule) => rule.visibility), ...guest.notes.map((note) => note.visibility)].filter((vis) => vis.startsWith("@#"));
  expect(tokens.length).toBeGreaterThan(1);
  return [...tokens, `${tokens[0]}!edit`];
}

const CALLS = (names: string[]): Array<[string, Call]> => [
  ["member", { audience: "member" }],
  ["guest", { audience: "guest" }],
  ["chat", { audience: "member", chatNames: names }],
  ["setup", { audience: "member", setupOnly: true }],
];

const summary = (reads: Reads) => ({ calls: total(reads.calls), docs: total(reads.docs), bytes: reads.bytes, byTable: reads.calls });

/** The world with no access snapshot held, so every reader scans the rows (`scanAccessRows`). */
async function scanned(w: PinnedWorld): Promise<PinnedWorld> {
  await w.t.run(async (ctx) => {
    for (const state of await ctx.db.query("nodeAccessState").collect()) await ctx.db.patch(state._id, { snapshot: undefined });
  });
  return w;
}

describe("authority answers exactly as before, from fewer reads", () => {
  test("member, guest, chat and setup reads, the same answer", async () => {
    const w = await world();
    const names = await chatNamesOf(w);
    for (const [label, call] of CALLS(names)) {
      const { old, now } = await both(w, w.pinned, call);
      expect([label, now]).toEqual([label, old]);
      // The query itself answers what the computation answers.
      const viaQuery = renderedRules(await w.t.query(internal.functions.nodesPrivacy.authority, { workspaceId: w.pinned, ...call }));
      expect([label, viaQuery]).toEqual([label, old]);
    }
    // Not a vacuous comparison: the audiences differ, and a chat reads some paths only to view.
    const member = await both(w, w.pinned, { audience: "member" });
    const guest = await both(w, w.pinned, { audience: "guest" });
    const chat = await both(w, w.pinned, { audience: "member", chatNames: names });
    expect(guest.old.folders).not.toEqual(member.old.folders);
    expect(guest.old.etag).toBe(member.old.etag);
    expect(chat.old.readOnly?.folders.length ?? 0).toBeGreaterThan(0);
    expect(member.old.folders.some((rule) => rule.prefix.startsWith("tex/groups"))).toBe(true);
  });

  test("a workspace with no rows, the same answer", async () => {
    const w = await pinnedWorld();
    const owner = await createUser(w.t, "bare@example.invalid");
    const bare = await createWorkspace(w.t, owner, "bare", { kind: "shared" });
    for (const [label, call] of CALLS([])) {
      const { old, now } = await both(w, bare, call);
      expect([label, now]).toEqual([label, old]);
    }
  });

  test("after an access change, the etag and the version move together, identically", async () => {
    const w = await world();
    const names = await chatNamesOf(w);
    const first = await both(w, w.pinned, { audience: "member" });
    await setRow(w, PLAN, "private", [{ kind: "user", userId: w.mel, role: "view" }]);
    for (const [label, call] of CALLS(names)) {
      const { old, now } = await both(w, w.pinned, call);
      expect([label, now]).toEqual([label, old]);
    }
    const second = await both(w, w.pinned, { audience: "member" });
    expect(second.now.accessVersion).toBeGreaterThan(first.now.accessVersion);
    expect(second.now.etag).not.toBe(first.now.etag);
    expect(second.now.etag.endsWith(`.${second.now.accessVersion}`)).toBe(true);
  });

  test("with no snapshot held, the same answer", async () => {
    const w = await scanned(await world());
    const names = await chatNamesOf(w);
    for (const [label, call] of CALLS(names)) {
      const { old, now, oldReads } = await both(w, w.pinned, call);
      expect([label, now]).toEqual([label, old]);
      expect(oldReads.calls.nodeAccess).toBeGreaterThan(0);
    }
  });

  test.each([
    ["a snapshot", world],
    ["no snapshot", async () => await scanned(await world())],
  ])("reads, with %s: strictly fewer, and the access rows and the version each read once", async (_, make) => {
    const w = await make();
    const names = await chatNamesOf(w);
    const printed: Record<string, unknown> = {};
    for (const [label, call] of CALLS(names)) {
      const { oldReads, newReads } = await both(w, w.pinned, call);
      printed[label] = { before: summary(oldReads), after: summary(newReads) };
      expect(total(newReads.calls)).toBeLessThan(total(oldReads.calls));
      expect(newReads.bytes).toBeLessThan(oldReads.bytes);
      expect(newReads.calls.nodeAccessVersions).toBe(1);
      expect(newReads.calls.nodeAccess ?? 0).toBe(oldReads.calls.nodeAccess === undefined ? 0 : 1);
      expect(newReads.calls.rowMoves).toBe(1);
      // Every table is read no more often than it was.
      for (const [table, calls] of Object.entries(newReads.calls)) expect([table, calls <= (oldReads.calls[table] ?? 0)]).toEqual([table, true]);
    }
    // Printed for the pull request's before/after.
    process.stderr.write(`nodesPrivacy.authority reads (${_}) ${JSON.stringify(printed)}\n`);
  });
});
