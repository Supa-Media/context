/**
 * Whose rows judge an outsider's grant (`functions/lib/grants/fromObject.ts`, SUPA-93 step 2): with
 * `shares.grants-from-object` on for an object-home workspace, the granted read, save and listing take the object's
 * answer (`ws.grants.view`) instead of Convex's copy. Proves: off, or not on its object, the object is never asked and
 * Convex answers as before; on, a grant the object refuses is refused though Convex's copy still names it (the read
 * action too); the object's view is what the grant is (path, names, edit, a folder's visible children); an object that
 * declines leaves it to Convex, unless the copy has stopped, when it refuses and Convex's rows are never read; the
 * reader's confirmed addresses and blocks travel to the object; a locator that could name nothing asks nobody; and an
 * object that cannot be reached fails the read rather than answering from the copy.
 *
 * Sabotage, each confirmed to fail here: `grantJudgeOf` ignoring the flag (the flag-off test fails), `resolveGrant`
 * falling back to Convex on `view: null` (both "took back" tests fail), and falling back to Convex on `served: false`
 * after the stop (the stopped-copy test fails).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type { ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { GRANTS_FROM_OBJECT_FLAG, resolveGrant } from "../../functions/lib/grants/fromObject";
import { captureError, errorCode, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
import { attachEmail, grantUser, noteIdOf, PLAN, readByNoteId, TEAM_NOTE, world, type World } from "./outsider.helpers";

vi.setConfig({ testTimeout: 30_000 });

const GATEWAY = "https://gateway.example.invalid";

type Answer = { served: false } | { served: true; view: null | Record<string, unknown> };

/** The object, as the control plane reaches it: every `ws.grants.view` asked, and the one answer it gives. */
let asked: { op: string; body: Record<string, unknown> }[] = [];
let answer: Answer | "unreachable" = { served: false };

function stubObject(w: World) {
  asked = [];
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith(GATEWAY)) return await w.backend.fetchImpl(url as never, init as never);
    const op = (JSON.parse(decodeURIComponent(new Headers(init?.headers).get("x-tex-call") ?? "{}")) as { op?: string }).op ?? "";
    asked.push({ op, body: JSON.parse(new TextDecoder().decode(init?.body as ArrayBuffer)) });
    if (answer === "unreachable") throw new Error("the object is not reachable");
    return Response.json(answer);
  });
}

/** An action's context over the test deployment, recording which Convex queries it ran. */
function actionCtx(w: World) {
  type Call = (ref: unknown, args: unknown) => Promise<unknown>;
  const queries: string[] = [];
  const ctx = {
    runQuery: (ref: unknown, args: unknown) => {
      queries.push(getFunctionName(ref as never));
      return (w.t.query as unknown as Call)(ref, args);
    },
    runMutation: (ref: unknown, args: unknown) => (w.t.mutation as unknown as Call)(ref, args),
    runAction: (ref: unknown, args: unknown) => (w.t.action as unknown as Call)(ref, args),
  } as unknown as ActionCtx;
  return { ctx, queries };
}

async function flagEveryone(w: World, flagId: string) {
  await w.t.run((ctx) => ctx.db.insert("featureFlags", { flagId, mode: "everyone", updatedAt: 1, updatedBy: w.owner }));
}

/** Kola is granted the plan by account in acme, and Convex's copy names him there. */
async function granted() {
  const w = await world();
  await grantUser(w, PLAN, w.kola);
  stubObject(w);
  const noteId = await noteIdOf(w, PLAN);
  return { w, noteId };
}

const CONVEX_SAYS = (noteId: string) => ({ path: PLAN, kind: "file", names: [`@#${noteId}`], canEdit: false, visible: null });

beforeEach(() => {
  answer = { served: false };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("off, or not on its object: Convex judges, as before", () => {
  test("the flag off on an object-home workspace never asks the object", async () => {
    const { w, noteId } = await granted();
    await putOnObject(w.t, w.ws);
    answer = { served: true, view: null };
    const { ctx } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).toEqual(CONVEX_SAYS(noteId));
    expect(asked).toEqual([]);
  });

  test("the flag on for a workspace not on its object never asks the object", async () => {
    const { w, noteId } = await granted();
    await flagEveryone(w, GRANTS_FROM_OBJECT_FLAG);
    answer = { served: true, view: null };
    const { ctx } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).toEqual(CONVEX_SAYS(noteId));
    expect(asked).toEqual([]);
  });
});

describe("on, for an object-home workspace: the object judges", () => {
  async function on() {
    const g = await granted();
    await putOnObject(g.w.t, g.w.ws);
    await flagEveryone(g.w, GRANTS_FROM_OBJECT_FLAG);
    return g;
  }

  test("a grant the object took back is refused, though Convex's copy still names it; Convex's grant is not read", async () => {
    const { w, noteId } = await on();
    answer = { served: true, view: null };
    const { ctx, queries } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).toBeNull();
    expect(asked).toEqual([{ op: "ws.grants.view", body: expect.objectContaining({ userId: w.kola, noteId }) }]);
    expect(queries).not.toContain("functions/shares:authorizeGrantRead");
  });

  test("the read itself refuses it as every other refusal", async () => {
    const { w, noteId } = await on();
    answer = { served: true, view: null };
    expect(errorCode(await captureError(() => readByNoteId(w, w.kola, noteId)))).toBe("SHARE_UNAVAILABLE");
  });

  test("the object's view is the grant: its path, names and edit, and for a listed folder the children it opens", async () => {
    const { w, noteId } = await on();
    answer = { served: true, view: { path: PLAN, kind: "file", noteId, names: [`@#${noteId}`, `@#${noteId}!edit`], mayEdit: true } };
    const { ctx } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, path: `/${PLAN}` })).toEqual({
      path: PLAN,
      kind: "file",
      names: [`@#${noteId}`, `@#${noteId}!edit`],
      canEdit: true,
      visible: null,
    });
    // The path went to the object as Convex reads it: normalized.
    expect(asked[0].body).toMatchObject({ path: PLAN });
    expect(asked[0].body).not.toHaveProperty("noteId");

    answer = { served: true, view: { path: "1-projects", kind: "folder", noteId: "f1", names: ["@#f1"], mayEdit: false, entries: [{ path: PLAN }], more: false } };
    const folder = await resolveGrant(ctx, w.kola, { workspaceId: w.ws, path: "1-projects" }, { list: true });
    expect(folder).toMatchObject({ path: "1-projects", kind: "folder", canEdit: false });
    expect([...(folder?.visible ?? [])]).toEqual([PLAN]);
    expect(folder?.visible?.has(TEAM_NOTE)).toBe(false);
    expect(asked[1].body).toMatchObject({ list: true });
  });

  test("an object that declines leaves it to Convex", async () => {
    const { w, noteId } = await on();
    answer = { served: false };
    const { ctx } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).toEqual(CONVEX_SAYS(noteId));
    expect(asked).toHaveLength(1);
  });

  test("the reader's confirmed addresses and everyone they blocked go to the object", async () => {
    const { w, noteId } = await on();
    await attachEmail(w.t, w.kola, "kola-second@example.invalid");
    await w.t.run((ctx) => ctx.db.insert("userBlocks", { blockerId: w.kola, blockedId: w.carol, createdAt: 1 }));
    answer = { served: true, view: null };
    const { ctx } = actionCtx(w);
    await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId });
    expect(asked[0].body.emails).toEqual(expect.arrayContaining(["kola-second@example.invalid"]));
    expect(asked[0].body.blocked).toEqual([w.carol]);
  });

  test("a locator that could name nothing asks nobody", async () => {
    const { w, noteId } = await on();
    const { ctx, queries } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId: "NOT AN ID" })).toBeNull();
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, path: "../x.md" })).toBeNull();
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId, path: PLAN })).toBeNull();
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws })).toBeNull();
    expect(asked).toEqual([]);
    expect(queries).not.toContain("functions/shares:authorizeGrantRead");
  });

  test("an object that cannot be reached fails the read, and the copy is not asked", async () => {
    const { w, noteId } = await on();
    answer = "unreachable";
    const { ctx, queries } = actionCtx(w);
    await expect(resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).rejects.toThrow();
    expect(queries).not.toContain("functions/shares:authorizeGrantRead");
  });
});

describe("once the copy has stopped, the object alone", () => {
  test("whatever the flag, the object is asked, and its declining refuses: Convex's rows are never read", async () => {
    const { w, noteId } = await granted();
    await putOnObject(w.t, w.ws);
    await stopTreeCopy(w.t);
    answer = { served: false };
    const { ctx, queries } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola, { workspaceId: w.ws, noteId })).toBeNull();
    expect(asked).toHaveLength(1);
    expect(queries).not.toContain("functions/shares:authorizeGrantRead");
  });

  test("and its view opens the grant", async () => {
    const { w, noteId } = await granted();
    await putOnObject(w.t, w.ws);
    await stopTreeCopy(w.t);
    answer = { served: true, view: { path: PLAN, kind: "file", noteId, names: [`@#${noteId}`], mayEdit: false } };
    const { ctx } = actionCtx(w);
    expect(await resolveGrant(ctx, w.kola as Id<"users">, { workspaceId: w.ws, noteId })).toEqual(CONVEX_SAYS(noteId));
  });
});
