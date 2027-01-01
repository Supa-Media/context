/**
 * Report and block on a note shared with you by name (a grant), from @shared.
 *
 *  1. **A report of a grant is never resolved**: only the workspace's object knows who it names, and a report is a
 *     mutation, which cannot ask it. It carries ids only: never the path, the title or the body.
 *  2. **A report is never an oracle.** A grant the caller holds, one they do not, a note id from another workspace and
 *     a made-up id all get the same receipt.
 *  3. **Blocking the person who granted it takes their grant away from the blocker**: it refuses to open, with the one
 *     refusal every other closed grant gets. A grant someone else also wrote keeps the note open. Unblocking restores
 *     it. Nothing is deleted. The rule here is the stand-in's (`standIn/outsider.helpers.ts`); the object's own is
 *     `apps/mcp/test/grantView.test.mjs`.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - keep a row if any grant on it is blocked (`&&` for `||` in the per-row fold): "a note someone else also granted
 *    stays open" fails;
 *  - answer a grant target `resolved: true`: "a grant the caller holds is not resolved either" fails.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { asUser, captureError, errorCode } from "../fixtures.helpers";
import { noteIdOf, PLAN, PLAN_MARKER, readByNoteId, refusalOf, SALARIES, setListFor, world, type World } from "./outsider.helpers";
import { nodeAt as treeNodeAt } from "../../functions/lib/nodes/paths";

vi.setConfig({ testTimeout: 30_000 });

const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.example.invalid/42";

let sent: string[] = [];
let clientIds = 0;
function clientId(): string {
  clientIds += 1;
  return clientIds.toString(16).padStart(24, "0");
}

beforeEach(() => {
  sent = [];
  process.env.FEEDBACK_SENTRY_DSN = DSN;
  delete process.env.FEEDBACK_INTAKE;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.FEEDBACK_SENTRY_DSN;
});

/** The world's bucket stub answers storage; the report's post is caught here. */
async function reportingWorld(): Promise<World> {
  const w = await world();
  const storage = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit & { body: Uint8Array }) => {
    if (!String(url).includes("ingest.example.invalid")) return storage(url, init);
    sent.push(new TextDecoder().decode(new Uint8Array(init.body)));
    return new Response("{}", { status: 200 });
  });
  return w;
}

function reportGrant(w: World, who: Id<"users">, workspaceId: string, noteId: string, alsoBlock = false) {
  return asUser(w.t, who).action(api.functions.reports.submitReport, {
    clientReportId: clientId(),
    target: { kind: "grant", workspaceId, noteId },
    reason: "harassment",
    alsoBlock,
  });
}

describe("a grant is reported by its note id", () => {
  test("a grant the caller holds is not resolved either: only the object knows it, and nobody is blocked", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.kola, role: "view" }]);
    await reportGrant(w, w.kola, w.ws, await noteIdOf(w, PLAN), true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('"resolved":"no"');
    expect(sent[0]).not.toContain(PLAN);
    expect(await w.t.run((ctx) => ctx.db.query("userBlocks").collect())).toEqual([]);
  });

  test("a note id the caller holds no grant on, one from another workspace and a made-up one get the same receipt", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.kola, role: "view" }]);
    const ungranted = await noteIdOf(w, SALARIES);
    const elsewhere = await noteIdOf(w, PLAN, w.beta);

    const receipts = [
      await reportGrant(w, w.kola, w.ws, ungranted),
      await reportGrant(w, w.kola, w.beta, elsewhere),
      await reportGrant(w, w.kola, w.ws, "not-a-note-id"),
      await reportGrant(w, w.kola, "not-a-workspace-id", "not-a-note-id"),
    ];
    for (const receipt of receipts) expect(Object.keys(receipt)).toEqual(["eventId"]);
    expect(sent).toHaveLength(4);
    for (const body of sent) expect(body).toContain('"resolved":"no"');
    // A member reporting a note the members can read is not an outsider's grant either.
    await reportGrant(w, w.bob, w.ws, await noteIdOf(w, PLAN));
    expect(sent[4]).toContain('"resolved":"no"');
  });
});

const block = (w: World, who: Id<"users">, blocked: Id<"users">) => w.t.run((ctx) => ctx.db.insert("userBlocks", { blockerId: who, blockedId: blocked, createdAt: 1 }));

describe("blocking the granter takes their grant away from the blocker", () => {
  test("the granter's note no longer opens", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.kola, role: "view" }]);
    const noteId = await noteIdOf(w, PLAN);
    expect(JSON.stringify(await readByNoteId(w, w.kola, noteId))).toContain(PLAN_MARKER);

    await block(w, w.kola, w.owner);

    const blocked = await captureError(() => readByNoteId(w, w.kola, noteId));
    const ungranted = await noteIdOf(w, SALARIES);
    const never = await captureError(() => readByNoteId(w, w.kola, ungranted));
    expect(errorCode(blocked)).toBe("SHARE_UNAVAILABLE");
    // The same refusal a note that was never granted gets.
    expect(refusalOf(blocked)).toBe(refusalOf(never));
    // Nothing is deleted: the grant row is still the owner's.
    const grants = await w.t.run((ctx) => ctx.db.query("nodeAccess").collect());
    expect(grants.some((grant) => grant.granteeUserId === w.kola)).toBe(true);
  });

  test("unblocking restores it", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.kola, role: "view" }]);
    const noteId = await noteIdOf(w, PLAN);
    await block(w, w.kola, w.owner);
    expect(errorCode(await captureError(() => readByNoteId(w, w.kola, noteId)))).toBe("SHARE_UNAVAILABLE");

    await asUser(w.t, w.kola).mutation(api.functions.blocks.unblockPerson, { userId: w.owner });

    expect(JSON.stringify(await readByNoteId(w, w.kola, noteId))).toContain(PLAN_MARKER);
  });

  test("a note someone else also granted stays open", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [{ kind: "user", userId: w.kola, role: "view" }]);
    const noteId = await noteIdOf(w, PLAN);
    // A second grant on the same row, written by a person Kola has not blocked.
    const node = await w.t.run(async (ctx) => treeNodeAt(ctx.db, w.ws, PLAN));
    await w.t.run((ctx) =>
      ctx.db.insert("nodeAccess", {
        workspaceId: w.ws,
        nodeId: node!._id,
        granteeKind: "user",
        granteeUserId: w.kola,
        role: "view",
        grantedBy: w.bob,
        at: Date.now(),
        source: "owner",
      }),
    );

    await block(w, w.kola, w.owner);

    expect(JSON.stringify(await readByNoteId(w, w.kola, noteId))).toContain(PLAN_MARKER);
  });

  test("a block by someone else changes nothing for the outsider", async () => {
    const w = await reportingWorld();
    await setListFor(w, PLAN, [
      { kind: "user", userId: w.kola, role: "view" },
      { kind: "user", userId: w.carol, role: "view" },
    ]);
    const noteId = await noteIdOf(w, PLAN);
    await block(w, w.carol, w.owner);

    expect(errorCode(await captureError(() => readByNoteId(w, w.carol, noteId)))).toBe("SHARE_UNAVAILABLE");
    expect(JSON.stringify(await readByNoteId(w, w.kola, noteId))).toContain(PLAN_MARKER);
  });
});
