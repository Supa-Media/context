/**
 * The old Vectorize index of a workspace that still has one: it is deleted
 * before its row is forgotten, so account and workspace deletion erase it.
 * Cloudflare is a fake that records every request.
 *
 * Sabotage: the release forgetting the row before the delete makes "a failed
 * delete keeps the row" fail.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { createUser, createWorkspace, seedAppSecret, setupTest, type TestConvex } from "./fixtures.helpers";
const TOKEN = "vectorize_operator_obviously_fake";
const ACCOUNT = "0123456789abcdef0123456789abcdef";

async function configured(t: TestConvex) {
  await seedAppSecret(t, "SEARCH_D1_API_TOKEN", TOKEN);
  await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", ACCOUNT);
}

async function workspace(t: TestConvex, slug: string) {
  const owner = await createUser(t, `${slug}-owner@example.com`);
  const workspaceId = await createWorkspace(t, owner, slug);
  return { owner, workspaceId };
}

async function row(t: TestConvex, workspaceId: Id<"workspaces">): Promise<Doc<"meaningIndexes"> | null> {
  return await t.run((ctx) =>
    ctx.db
      .query("meaningIndexes")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique(),
  );
}

async function cancelScheduled(t: TestConvex) {
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
}

interface Recorded {
  method: string;
  url: string;
  body: unknown;
  authorization: string | undefined;
}

/** A Cloudflare whose answers the test chooses per request. */
function stubCloudflare(answer: (request: Recorded) => { status: number; body: unknown }) {
  const requests: Recorded[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const request: Recorded = {
      method: init?.method ?? "GET",
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      authorization: (init?.headers as Record<string, string> | undefined)?.Authorization,
    };
    requests.push(request);
    const { status, body } = answer(request);
    return {
      ok: status < 400,
      status,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => body,
    };
  });
  return requests;
}

const ok = (result: unknown = {}) => ({ status: 200, body: { success: true, errors: [], result } });
const fail = (status: number, message = "nope") => ({
  status,
  body: { success: false, errors: [{ code: 1000, message }] },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("turning it off", () => {
  async function ready(t: TestConvex, slug: string) {
    const { owner, workspaceId } = await workspace(t, slug);
    await t.run((ctx) =>
      ctx.db.insert("meaningIndexes", {
        workspaceId,
        enabled: true,
        enabledAt: 1,
        status: "ready",
        indexName: `context-meaning-${workspaceId}`,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    return { owner, workspaceId };
  }

  test("the index is deleted, then the row is forgotten", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await ready(t, "off");
    expect((await t.mutation(internal.functions.meaningSearch.disable, { workspaceId })).releasing).toBe(true);
    await cancelScheduled(t);
    expect((await row(t, workspaceId))?.status).toBe("releasing");
    const requests = stubCloudflare(() => ok());
    const result = await t.action(internal.functions.meaningProvision.releaseMeaningIndex, { workspaceId });
    expect(result.released).toBe(true);
    expect(requests.map((request) => request.method)).toEqual(["DELETE"]);
    expect(requests[0].url).toContain(`/vectorize/v2/indexes/context-meaning-${workspaceId}`);
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("an index that is already gone counts as deleted", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await ready(t, "already-gone");
    await t.mutation(internal.functions.meaningSearch.disable, { workspaceId });
    await cancelScheduled(t);
    stubCloudflare(() => fail(404));
    expect((await t.action(internal.functions.meaningProvision.releaseMeaningIndex, { workspaceId })).released).toBe(true);
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("a failed delete keeps the row", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await ready(t, "kept");
    await t.mutation(internal.functions.meaningSearch.disable, { workspaceId });
    await cancelScheduled(t);
    stubCloudflare(() => fail(503));
    expect((await t.action(internal.functions.meaningProvision.releaseMeaningIndex, { workspaceId })).released).toBe(false);
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("releasing");
    expect(after?.indexName).toBe(`context-meaning-${workspaceId}`);
  });

  /** Sabotage: drop `if (row.enabled)` from `forgetMeaningIndexHandler`. */
  test("with the search on, the old index goes and the switch stays on", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await ready(t, "back-on");
    const requests = stubCloudflare(() => ok());
    expect((await t.action(internal.functions.meaningProvision.releaseMeaningIndex, { workspaceId })).released).toBe(true);
    expect(requests).toHaveLength(1);
    const after = await row(t, workspaceId);
    expect(after).toMatchObject({ enabled: true, status: "ready" });
    expect(after?.indexName).toBeUndefined();
    expect(await t.query(internal.functions.meaningSearch.meaningOnForWorkspace, { workspaceId })).toBe(true);
  });
});
