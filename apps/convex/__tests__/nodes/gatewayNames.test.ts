/**
 * `POST /gateway/tree/facts` with `ask: "names", count: true` (`functions/lib/nodes/gatewayNames.ts`): how many notes
 * there are, for the free plan's cap.
 *
 * What is proved:
 *  - the count is unfiltered, so only a grant that may write here may ask: `owner` or `editor`, with `context:write`;
 *    every other caller gets `{ served: false }`;
 *  - the count counts notes only;
 *  - which names are taken is not answered here: the workspace's object says it alone;
 *  - a bound workspace whose tree is not ready says `served: false`, never a count.
 *
 * Sabotage (temporary local edits, reverted):
 *  - dropping the role check in `writableWorkspace`: the member is answered;
 *  - dropping the `context:write` check: the read-only grant is answered.
 */

import { seedTreeRows } from "../fixtures.helpers";
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { isNoteKey } from "../../functions/lib/noteCount";
import { gatewayPost, seedStorageBinding } from "../fixtures.helpers";
import { registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { translateMirror } from "../seededRules.helpers";

type T = ReturnType<typeof convexTest>;

const OWNER = token("names_owner");
const EDITOR = token("names_editor");
const MEMBER = token("names_member");
const READER = token("names_reader");
const OTHER = token("names_other");
const CLIENT = "mcp_client_names";

const RULES = {
  etag: "privacy-1",
  invalid: false,
  folders: [
    { prefix: "1-projects/", visibility: "team" },
    { prefix: "1-projects/secret/", visibility: "private" },
  ],
  notes: [],
};

const PATHS = ["privacy.md", "index.md", "1-projects/plan.md", "1-projects/secret/codes.md", "2-areas/photo.png"];

async function proved(t: T, workspaceId: Id<"workspaces">, paths: string[]) {
  await seedTreeRows(t, workspaceId, paths.map((path) => ({ path, etag: `e-${path}`, size: path.length, uploaded: 1_000 })));
  await translateMirror(t, workspaceId, RULES);
}

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const user = (email: string) => ctx.db.insert("users", { email, emailVerificationTime: now } as never);
    const ownerId = await user("owner@example.test");
    const editorId = await user("editor@example.test");
    const memberId = await user("member@example.test");
    const outsiderId = await user("outsider@example.test");
    const workspace = (slug: string, createdBy: Id<"users">) =>
      ctx.db.insert("workspaces", {
        slug,
        displayName: slug,
        createdBy,
        kind: "shared",
        structureTemplate: "para",
        createdAt: now,
        updatedAt: now,
      });
    const ws = await workspace("acme", ownerId);
    const other = await workspace("other", outsiderId);
    const fresh = await workspace("fresh", ownerId);
    const member = (workspaceId: Id<"workspaces">, userId: Id<"users">, role: "owner" | "editor" | "member") =>
      ctx.db.insert("workspaceMembers", { workspaceId, userId, role, joinedAt: now });
    await member(ws, ownerId, "owner");
    await member(ws, editorId, "editor");
    await member(ws, memberId, "member");
    await member(other, outsiderId, "owner");
    await member(fresh, ownerId, "owner");
    return { ws, other, fresh, ownerId, editorId, memberId, outsiderId };
  });
  await proved(t, ids.ws, PATHS);
  await proved(t, ids.other, ["privacy.md", "1-projects/theirs.md"]);
  await registerClient(t, CLIENT);
  const grant = (accessToken: string, userId: Id<"users">, workspaceId: Id<"workspaces">, scopes: string[]) =>
    seedConnectedClient(t, { workspaceId, userId, clientId: CLIENT, accessToken, scopes });
  await grant(OWNER, ids.ownerId, ids.ws, ["context:read", "context:write", "context:private"]);
  await grant(EDITOR, ids.editorId, ids.ws, ["context:read", "context:write"]);
  await grant(MEMBER, ids.memberId, ids.ws, ["context:read", "context:write"]);
  await grant(READER, ids.ownerId, ids.ws, ["context:read", "context:private"]);
  await grant(OTHER, ids.outsiderId, ids.other, ["context:read", "context:write", "context:private"]);
  return { t, ...ids };
}

async function names(t: T, body: Record<string, unknown>) {
  const response = await gatewayPost(t, "/gateway/tree/facts", { ask: "names", ...body });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

describe("POST /gateway/tree/facts, ask: names", () => {
  test("anyone who may not write here is answered as a tree that does not serve", async () => {
    const { t, ws, other } = await fixture();
    for (const body of [
      { accessToken: MEMBER, expectedWorkspaceId: ws, count: true },
      { accessToken: READER, expectedWorkspaceId: ws, count: true },
      { accessToken: OTHER, expectedWorkspaceId: ws, count: true },
      { accessToken: OWNER, expectedWorkspaceId: other, count: true },
      { accessToken: token("names_unknown"), expectedWorkspaceId: ws, count: true },
      { accessToken: OWNER, expectedWorkspaceId: ws },
      { accessToken: OWNER, expectedWorkspaceId: ws, paths: ["1-projects/plan.md"] },
    ]) {
      expect(await names(t, body), JSON.stringify(body)).toEqual({ served: false });
    }
  });

  test("the count counts notes, for the free plan's cap", async () => {
    const { t, ws } = await fixture();
    for (const accessToken of [OWNER, EDITOR]) {
      // The photo is not a note; whatever `isNoteKey` calls one is.
      expect(await names(t, { accessToken, expectedWorkspaceId: ws, count: true })).toEqual({ served: true, notes: PATHS.filter(isNoteKey).length });
    }
    expect(PATHS.filter(isNoteKey)).not.toContain("2-areas/photo.png");
  });

  test("a bound workspace whose tree is not ready says it is not served, never a count", async () => {
    const { t, fresh, ownerId } = await fixture();
    await seedStorageBinding(t, { workspaceId: fresh, boundBy: ownerId, status: "connected" });
    await seedConnectedClient(t, {
      workspaceId: fresh,
      userId: ownerId,
      clientId: CLIENT,
      accessToken: token("names_fresh"),
      scopes: ["context:read", "context:write", "context:private"],
    });
    expect(await names(t, { accessToken: token("names_fresh"), expectedWorkspaceId: fresh, count: true })).toEqual({
      served: false,
    });
  });
});
