/**
 * Shared with me through the objects (`shares.listSharedWithMeNow`, `functions/lib/shares/sharedWithMeNow.ts`, SUPA-93
 * step 2): the list as the live query has it, with each grant in a workspace whose object judges grants
 * (`shares.grants-from-object` on, or the tree copy stopped) asked of that object by its note id. Proves: off, the object
 * is never asked and the list is the live query's; on, a grant the object took back leaves the list though Convex's copy
 * still names it, and one it opens stays; a declining object leaves Convex's answer while the copy is kept and drops the
 * grant once it has stopped; an object that cannot be reached drops that workspace's grants rather than answering from
 * the copy; and the reader's addresses and blocks travel to the object.
 *
 * Sabotage, each confirmed to fail here: `keptByObjects` returning `items` unchanged (the "took back", unreachable and stopped-copy tests fail),
 * `grantsTheObjectKeeps` keeping `served: false` after the stop (the stopped-copy test fails), and keeping every grant
 * on `ObjectUnreachable` (the unreachable test fails).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { GRANTS_FROM_OBJECT_FLAG } from "../../functions/lib/grants/fromObject";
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

async function flagEveryone(w: World, flagId: string) {
  await w.t.run((ctx) => ctx.db.insert("featureFlags", { flagId, mode: "everyone", updatedAt: 1, updatedBy: w.owner }));
}

/** Kola holds a grant on the plan in acme by account. */
async function granted() {
  const w = await world();
  await grantUser(w, PLAN, w.kola);
  stubObject(w);
  const noteId = await noteIdOf(w, PLAN);
  return { w, noteId };
}

async function on() {
  const g = await granted();
  await putOnObject(g.w.t, g.w.ws);
  await flagEveryone(g.w, GRANTS_FROM_OBJECT_FLAG);
  return g;
}

const grantsIn = (items: { kind: string; entryPath: string }[]) => items.filter((item) => item.kind === "grant").map((item) => item.entryPath);
const listNow = (w: World) => asUser(w.t, w.kola).action(api.functions.shares.listSharedWithMeNow, {});
const listLive = (w: World) => asUser(w.t, w.kola).query(api.functions.shares.listSharedWithMe, {});

beforeEach(() => {
  answer = { served: false };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("off: the live query's list, and the object is never asked", () => {
  test("an object-home workspace with the flag off", async () => {
    const { w } = await granted();
    await putOnObject(w.t, w.ws);
    answer = { served: true, view: null };
    const now = await listNow(w);
    expect(grantsIn(now)).toEqual([PLAN]);
    expect(now).toEqual(await listLive(w));
    expect(asked).toEqual([]);
  });

  test("the flag on for a workspace not on its object", async () => {
    const { w } = await granted();
    await flagEveryone(w, GRANTS_FROM_OBJECT_FLAG);
    answer = { served: true, view: null };
    expect(grantsIn(await listNow(w))).toEqual([PLAN]);
    expect(asked).toEqual([]);
  });
});

describe("on, for an object-home workspace: the object judges each grant", () => {
  test("a grant the object took back leaves the list, though Convex's copy still names it", async () => {
    const { w, noteId } = await on();
    answer = { served: true, view: null };
    expect(grantsIn(await listLive(w))).toEqual([PLAN]);
    expect(grantsIn(await listNow(w))).toEqual([]);
    expect(asked).toEqual([{ op: "ws.grants.view", body: expect.objectContaining({ userId: w.kola, noteId }) }]);
  });

  test("a grant the object opens stays", async () => {
    const { w, noteId } = await on();
    answer = { served: true, view: { path: PLAN, kind: "file", noteId, names: [`@#${noteId}`], mayEdit: false } };
    expect(grantsIn(await listNow(w))).toEqual([PLAN]);
  });

  test("an object that declines leaves Convex's answer while the copy is kept", async () => {
    const { w } = await on();
    answer = { served: false };
    expect(grantsIn(await listNow(w))).toEqual([PLAN]);
    expect(asked).toHaveLength(1);
  });

  test("the reader's blocks go to the object", async () => {
    const { w } = await on();
    await w.t.run((ctx) => ctx.db.insert("userBlocks", { blockerId: w.kola, blockedId: w.carol, createdAt: 1 }));
    answer = { served: false };
    await listNow(w);
    expect(asked[0].body.blocked).toEqual([w.carol]);
  });

  test("an object that cannot be reached drops that workspace's grants, never answering from the copy", async () => {
    const { w } = await on();
    answer = "unreachable";
    expect(grantsIn(await listNow(w))).toEqual([]);
  });
});

describe("once the copy has stopped, the object alone", () => {
  test("whatever the flag, a declining object drops the grant", async () => {
    const { w } = await granted();
    await putOnObject(w.t, w.ws);
    await stopTreeCopy(w.t);
    answer = { served: false };
    expect(grantsIn(await listNow(w))).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});
