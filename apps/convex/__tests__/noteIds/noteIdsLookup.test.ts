/**
 * `POST /gateway/note-ids/lookup` (`functions/lib/noteIds/http.ts`): who may
 * ask, and how much. What it answers is `noteIdsKeyedRoutes.test.ts`'s.
 *
 * What is proved: a member of another workspace, a bad gateway secret and a
 * missing token get refusals, and a request of more than 200 paths (or none)
 * is a 400.
 *
 * Sabotage (temporary local edit, reverted): dropping the 200-path bound fails
 * the 201-path case.
 */

import { describe, expect, test } from "vitest";
import { gatewayPost, responseFingerprint } from "../fixtures.helpers";
import { bodyOf } from "../controlPlane/fixtures.helpers";
import { MEMBER, OUTSIDER, OWNER, PLAN, fixture, seedCopies, type Fixture } from "./noteIdsGateway.helpers";

const LOOKUP = "/gateway/note-ids/lookup";

async function lookup(f: Fixture, body: Record<string, unknown>, options: { secret?: string | null } = {}) {
  return await gatewayPost(f.t, LOOKUP, body, options);
}

describe("POST /gateway/note-ids/lookup", () => {
  test("a grant of another workspace's member is refused, and nothing of this workspace is answered", async () => {
    const f = await fixture();
    await seedCopies(f);
    const response = await lookup(f, { accessToken: OUTSIDER, workspaceId: f.ws, paths: [PLAN] });
    expect(await bodyOf(response)).toEqual({ served: false });
    const reverse = await lookup(f, { accessToken: MEMBER, workspaceId: f.other, paths: ["1-projects/theirs.md"] });
    expect(await bodyOf(reverse)).toEqual({ served: false });
  });

  test("a refused request is the same bytes as one for a workspace that does not exist", async () => {
    const f = await fixture();
    await seedCopies(f);
    const forbidden = await responseFingerprint(await lookup(f, { accessToken: OUTSIDER, workspaceId: f.ws, paths: [PLAN] }));
    const nonexistent = await responseFingerprint(
      await lookup(f, { accessToken: OUTSIDER, workspaceId: f.ws.replace(/.$/, "x"), paths: [PLAN] }),
    );
    expect(forbidden).toBe(nonexistent);
  });

  test("a missing or unknown access token is refused, and so is a token for nothing", async () => {
    const f = await fixture();
    await seedCopies(f);
    expect(await bodyOf(await lookup(f, { workspaceId: f.ws, paths: [PLAN] }))).toEqual({ served: false });
    expect(await bodyOf(await lookup(f, { accessToken: "cat_nobody", workspaceId: f.ws, paths: [PLAN] }))).toEqual({
      served: false,
    });
  });

  test("a wrong gateway secret, or none, is refused before anything is read", async () => {
    const f = await fixture();
    await seedCopies(f);
    const body = { accessToken: OWNER, workspaceId: f.ws, paths: [PLAN] };
    expect((await lookup(f, body, { secret: "not-the-secret" })).status).toBe(401);
    expect((await lookup(f, body, { secret: null })).status).toBe(401);
  });

  test("more than 200 paths, no paths, or a path list that is not one is a 400", async () => {
    const f = await fixture();
    await seedCopies(f);
    const many = Array.from({ length: 201 }, (_, index) => `1-projects/many-${index}.md`);
    expect((await lookup(f, { accessToken: OWNER, workspaceId: f.ws, paths: many })).status).toBe(400);
    expect((await lookup(f, { accessToken: OWNER, workspaceId: f.ws, paths: [] })).status).toBe(400);
    expect((await lookup(f, { accessToken: OWNER, workspaceId: f.ws, paths: PLAN })).status).toBe(400);
    expect((await lookup(f, { accessToken: OWNER, workspaceId: f.ws, paths: [1] })).status).toBe(400);
  });

  test("exactly 200 paths is accepted", async () => {
    const f = await fixture();
    await seedCopies(f);
    const paths = Array.from({ length: 200 }, (_, index) => `1-projects/many-${index}.md`);
    paths[0] = PLAN;
    const response = await lookup(f, { accessToken: OWNER, workspaceId: f.ws, paths });
    expect(response.status).toBe(200);
    expect(Object.keys((await bodyOf(response)).notes as object)).toEqual([PLAN]);
  });
});

