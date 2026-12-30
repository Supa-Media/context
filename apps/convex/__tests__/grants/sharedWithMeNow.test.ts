/**
 * Shared with me's grants through the objects (`sharedTitles.now` with `hidden`, `functions/lib/shares/sharedWithMeNow.ts`,
 * SUPA-93 step 2): each grant the list holds in a workspace whose object judges grants (it is on its
 * object) is asked of that object by its note id, and the ones it refuses are named for the app to
 * leave out. Proves: not on its object, the object is never asked and nothing is named; without `hidden`, the answer is the titles
 * alone, as older apps take it; on it, a grant the object took back leaves the list though Convex's copy
 * still names it, and one it opens stays; a declining object leaves Convex's answer while the copy is kept and drops the
 * grant once it has stopped; an object that cannot be reached drops that workspace's grants rather than answering from
 * the copy; and the reader's addresses and blocks travel to the object.
 *
 * Sabotage, each confirmed to fail here: `grantsTheObjectsRefuse` naming nothing (the "took back", unreachable and stopped-copy tests fail),
 * `grantsTheObjectKeeps` keeping `served: false` after the stop (the stopped-copy test fails), and keeping every grant
 * on `ObjectUnreachable` (the unreachable test fails).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { asUser, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
import { grantUser, noteIdOf, PLAN, world, type World } from "./outsider.helpers";

vi.setConfig({ testTimeout: 30_000 });

const GATEWAY = "https://gateway.example.invalid";

type Answer = { served: false } | { served: true; view: null | Record<string, unknown> };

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

/** Kola holds a grant on the plan in acme by account. */
async function granted() {
  const w = await world();
  await grantUser(w, PLAN, w.kola);
  stubObject(w);
  const noteId = await noteIdOf(w, PLAN);
  return { w, noteId };
}

async function onObject() {
  const g = await granted();
  await putOnObject(g.w.t, g.w.ws);
  return g;
}

type Answer2 = { titles: unknown[]; hidden: { workspaceId: string; noteId: string }[] };
const listLive = (w: World) => asUser(w.t, w.kola).query(api.functions.shares.listSharedWithMe, {});
/** The grants the list shows once the app leaves out what `now` names. */
async function listNow(w: World): Promise<string[]> {
  const named = (await asUser(w.t, w.kola).action(api.functions.sharedTitles.now, { hidden: true })) as Answer2;
  const hidden = new Set(named.hidden.map((grant) => `${grant.workspaceId}/${grant.noteId}`));
  return (await listLive(w))
    .filter((item) => item.kind === "grant" && !hidden.has(`${item.workspaceId}/${item.noteId}`))
    .map((item) => item.entryPath);
}

beforeEach(() => {
  answer = { served: false };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the live query's list, and the object is never asked", () => {
  test("without hidden the answer is the titles alone, and the object's grant view is not asked", async () => {
    const { w } = await onObject();
    answer = { served: true, view: null };
    expect(Array.isArray(await asUser(w.t, w.kola).action(api.functions.sharedTitles.now, {}))).toBe(true);
    expect(asked.filter((call) => call.op === "ws.grants.view")).toEqual([]);
  });

  test("a workspace not on its object", async () => {
    const { w } = await granted();
    answer = { served: true, view: null };
    expect(await listNow(w)).toEqual([PLAN]);
    expect(asked.filter((call) => call.op === "ws.grants.view")).toEqual([]);
  });
});

describe("for an object-home workspace: the object judges each grant", () => {
  test("a grant the object took back leaves the list, though Convex's copy still names it", async () => {
    const { w, noteId } = await onObject();
    answer = { served: true, view: null };
    expect((await listLive(w)).filter((item) => item.kind === "grant").map((item) => item.entryPath)).toEqual([PLAN]);
    expect(await listNow(w)).toEqual([]);
    expect(asked.filter((call) => call.op === "ws.grants.view")).toEqual([{ op: "ws.grants.view", body: expect.objectContaining({ userId: w.kola, noteId }) }]);
  });

  test("a grant the object opens stays", async () => {
    const { w, noteId } = await onObject();
    answer = { served: true, view: { path: PLAN, kind: "file", noteId, names: [`@#${noteId}`], mayEdit: false } };
    expect(await listNow(w)).toEqual([PLAN]);
  });

  test("an object that declines leaves Convex's answer while the copy is kept", async () => {
    const { w } = await onObject();
    answer = { served: false };
    expect(await listNow(w)).toEqual([PLAN]);
    expect(asked.filter((call) => call.op === "ws.grants.view")).toHaveLength(1);
  });

  test("the reader's blocks go to the object", async () => {
    const { w } = await onObject();
    await w.t.run((ctx) => ctx.db.insert("userBlocks", { blockerId: w.kola, blockedId: w.carol, createdAt: 1 }));
    answer = { served: false };
    await listNow(w);
    expect(asked.find((call) => call.op === "ws.grants.view")?.body.blocked).toEqual([w.carol]);
  });

  test("an object that cannot be reached drops that workspace's grants, never answering from the copy", async () => {
    const { w } = await onObject();
    answer = "unreachable";
    expect(await listNow(w)).toEqual([]);
  });
});

describe("once the copy has stopped, the object alone", () => {
  test("a declining object drops the grant", async () => {
    const { w } = await granted();
    await putOnObject(w.t, w.ws);
    await stopTreeCopy(w.t);
    answer = { served: false };
    expect(await listNow(w)).toEqual([]);
    expect(asked.filter((call) => call.op === "ws.grants.view")).toHaveLength(1);
  });
});

describe("one combined list for the personal object's change signal", () => {
  test("an object revocation removes the entire row from the response", async () => {
    const { w } = await onObject();
    answer = { served: true, view: null };
    expect(await asUser(w.t, w.kola).action(api.functions.sharedTitles.now, { list: true })).toEqual({ items: [] });
    expect(asked.filter((call) => call.op === "ws.grants.view")).toHaveLength(1);
  });

  test("keeps the authenticated recipient's row only and requires sign-in", async () => {
    const { w, noteId } = await onObject();
    answer = { served: true, view: { path: PLAN, kind: "file", noteId, names: [`@#${noteId}`], mayEdit: false } };
    expect(await asUser(w.t, w.kola).action(api.functions.sharedTitles.now, { list: true })).toMatchObject({
      items: [{ kind: "grant", noteId, entryPath: PLAN }],
    });
    await expect(w.t.action(api.functions.sharedTitles.now, { list: true })).rejects.toThrow();
  });
});
