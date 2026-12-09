/**
 * `/gateway/workspaces/members`, the group ops: AN OWNER MANAGES A SHARED
 * WORKSPACE'S PEOPLE GROUPS THROUGH AN AGENT, WITH THE APP'S OWN HANDLERS
 * (Agent parity, 2026-12-06; `functions/lib/workspaces/groupOps.ts`).
 *
 * What is proved here:
 *
 *  1. The owner makes a group by its label and lists the groups, with no
 *     email address anywhere in the answer.
 *  2. The owner names members in a group by @handle or email and takes them
 *     out, each audited with the agent's client; someone not in the
 *     workspace is never named.
 *  3. Deleting a group releases its name, audited.
 *  4. Only an owner: an editor is told so in words, a read-only grant and an
 *     outsider get the bare `null`; a personal workspace is refused.
 *  5. A missing group or who is the bare `null`; an unknown group and a bad
 *     label are refused in words.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   the route skipping its owner check                               0
 *     (`owned()` and the app's handlers still refuse)
 *   `list` adding members' emails                                     1
 *   `group_add` skipping its own workspace-member lookup              0
 *     (`addGroupMemberAs` still refuses NOT_A_MEMBER, in the same words)
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { addMember, createUser, createWorkspace, gatewayPost } from "../fixtures.helpers";
import { fixture } from "../files/fixtures.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const CLIENT = "mcp_client_groups";
const OWNER = token("groups_owner");
const OWNER_READONLY = token("groups_owner_ro");
const EDITOR = token("groups_editor");
const OUTSIDER = token("groups_outsider");
const WRITE = ["context:read", "context:write"];
const MEMBERS = "/gateway/workspaces/members";

async function world() {
  const f = await fixture();
  await registerClient(f.t, CLIENT);
  const grant = (accessToken: string, userId: Id<"users">, workspaceId: Id<"workspaces">, scopes = WRITE) =>
    seedConnectedClient(f.t, { workspaceId, userId, clientId: CLIENT, accessToken, scopes });
  await grant(OWNER, f.owner, f.workspaceId, [...WRITE, "context:private"]);
  await grant(OWNER_READONLY, f.owner, f.workspaceId, ["context:read"]);
  await grant(EDITOR, f.editor, f.workspaceId);
  const outsider = await createUser(f.t, "outsider@example.invalid");
  await grant(OUTSIDER, outsider, await createWorkspace(f.t, outsider, "outsider"));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const post = async (body: Record<string, unknown>) => (await bodyOf(await gatewayPost(f.t, MEMBERS, body))) as { members: any };
  const made = await bodyOf(
    await gatewayPost(f.t, "/gateway/workspaces/create", { accessToken: OWNER, expectedWorkspaceId: f.workspaceId, slug: "crew", name: "Crew" }),
  );
  expect(made.workspace).toMatchObject({ ok: true, slug: "crew" });
  const crew = await f.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "crew")).unique())!._id);
  await addMember(f.t, crew, f.editor, "editor", f.owner);
  await addMember(f.t, crew, f.reader, "member", f.owner);
  // The stranger has a personal workspace, @elsewhere, so she is found by handle too.
  await addMember(f.t, crew, f.stranger, "member", f.owner);
  return { ...f, crew, outsider, post };
}

type World = Awaited<ReturnType<typeof world>>;

async function stateOf(w: World) {
  return await w.t.run(async (ctx) => {
    const groups = await ctx.db
      .query("workspaceGroups")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", w.crew))
      .collect();
    const named = [];
    for (const group of groups) {
      const rows = await ctx.db
        .query("workspaceGroupMembers")
        .withIndex("by_group", (q) => q.eq("groupId", group._id))
        .collect();
      named.push([group.name, rows.map((row) => row.userId).sort()]);
    }
    const claims = await ctx.db.query("names").collect();
    const audit = await ctx.db
      .query("auditEvents")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", w.crew))
      .collect();
    return {
      named,
      claimed: claims.filter((c) => c.kind === "group").map((c) => c.name),
      changes: audit.filter((a) => a.action.startsWith("group.")).map((a) => [a.action, a.actorUserId, a.actorClientId]),
    };
  });
}

const as = (w: World, accessToken: string, rest: Record<string, unknown>) => w.post({ accessToken, expectedWorkspaceId: w.crew, ...rest });

describe("/gateway/workspaces/members group ops", () => {
  test("the owner makes a group by its label and lists it, with no email in the answer", async () => {
    const w = await world();
    const made = await as(w, OWNER, { op: "make_group", group: "Leads" });
    expect(made.members).toEqual({ ok: true, done: "made", group: "@crew-leads" });
    await as(w, OWNER, { op: "group_add", group: "leads", who: "editor@example.invalid" });
    const listed = await as(w, OWNER, { op: "groups" });
    expect(listed.members).toEqual({ ok: true, groups: [{ name: "crew-leads", label: "leads", members: [{ live: true }], shared: 0 }] });
    expect(JSON.stringify(listed)).not.toMatch(/example\.invalid/);
    expect((await stateOf(w)).changes).toEqual([
      ["group.created", w.owner, CLIENT],
      ["group.member_added", w.owner, CLIENT],
    ]);
  });

  test("the owner names members by @handle or email and takes one out, audited; only workspace members", async () => {
    const w = await world();
    await as(w, OWNER, { op: "make_group", group: "leads" });
    expect((await as(w, OWNER, { op: "group_add", group: "@crew-leads", who: "@elsewhere" })).members).toEqual({
      ok: true,
      done: "added",
      group: "@crew-leads",
      who: "@elsewhere",
      shared: 0,
    });
    expect((await as(w, OWNER, { op: "group_add", group: "leads", who: "Reader@Example.invalid" })).members).toMatchObject({ ok: true, done: "added" });
    const outsider = await as(w, OWNER, { op: "group_add", group: "leads", who: "outsider@example.invalid" });
    expect(outsider.members).toEqual({ ok: false, message: expect.stringMatching(/invite them first/) });
    expect((await stateOf(w)).named).toEqual([["crew-leads", [w.reader, w.stranger].sort()]]);

    expect((await as(w, OWNER, { op: "group_remove", group: "leads", who: "@elsewhere" })).members).toEqual({
      ok: true,
      done: "removed",
      group: "@crew-leads",
      who: "@elsewhere",
    });
    const notIn = await as(w, OWNER, { op: "group_remove", group: "leads", who: "editor@example.invalid" });
    expect(notIn.members).toEqual({ ok: false, message: expect.stringMatching(/is not in @crew-leads/) });
    const state = await stateOf(w);
    expect(state.named).toEqual([["crew-leads", [w.reader]]]);
    expect(state.changes.map((c) => c[0])).toEqual(["group.created", "group.member_added", "group.member_added", "group.member_removed"]);
    expect(state.changes.every((c) => c[2] === CLIENT)).toBe(true);
  });

  test("an add answers how many folders and notes the group opens, counted once each, and the list says the same", async () => {
    // Billy's privacy condition (2026-12-06): an add widens access at once, so the owner is told how much.
    const w = await world();
    await as(w, OWNER, { op: "make_group", group: "leads" });
    await w.t.run(async (ctx) => {
      const group = (await ctx.db.query("workspaceGroups").withIndex("by_workspace", (q) => q.eq("workspaceId", w.crew)).unique())!;
      for (const path of ["plans", "plans/q1.md"]) {
        const nodeId = await ctx.db.insert("nodes", { workspaceId: w.crew, path, name: path.split("/").at(-1)!, kind: path.endsWith(".md") ? "file" : "folder", observedAt: 1 });
        // A view and an edit grant on the same note count it once.
        for (const role of path.endsWith(".md") ? (["view", "edit"] as const) : (["view"] as const)) {
          await ctx.db.insert("nodeAccess", { workspaceId: w.crew, nodeId, granteeKind: "group", granteeGroupId: group._id, role, grantedBy: w.owner, at: 1, source: "owner" });
        }
      }
      // Shared with someone else, not the group: not counted.
      const other = await ctx.db.insert("nodes", { workspaceId: w.crew, path: "mine.md", name: "mine.md", kind: "file", observedAt: 1 });
      await ctx.db.insert("nodeAccess", { workspaceId: w.crew, nodeId: other, granteeKind: "user", granteeUserId: w.reader, role: "view", grantedBy: w.owner, at: 1, source: "owner" });
    });
    expect((await as(w, OWNER, { op: "group_add", group: "leads", who: "@elsewhere" })).members).toMatchObject({ ok: true, done: "added", shared: 2 });
    expect((await as(w, OWNER, { op: "groups" })).members.groups).toEqual([expect.objectContaining({ name: "crew-leads", shared: 2 })]);
  });

  test("deleting a group releases its name, audited", async () => {
    const w = await world();
    await as(w, OWNER, { op: "make_group", group: "leads" });
    await as(w, OWNER, { op: "group_add", group: "leads", who: "@elsewhere" });
    expect((await stateOf(w)).claimed).toContain("crew-leads");
    expect((await as(w, OWNER, { op: "delete_group", group: "leads" })).members).toEqual({ ok: true, done: "deleted", group: "@crew-leads" });
    const state = await stateOf(w);
    expect(state.named).toEqual([]);
    expect(state.claimed).not.toContain("crew-leads");
    expect(state.changes.at(-1)).toEqual(["group.deleted", w.owner, CLIENT]);
    expect((await as(w, OWNER, { op: "make_group", group: "leads" })).members).toMatchObject({ ok: true });
  });

  test("only an owner: an editor is told so, a read-only grant and an outsider get null, a personal workspace is refused", async () => {
    const w = await world();
    await as(w, OWNER, { op: "make_group", group: "leads" });
    const before = await stateOf(w);
    for (const rest of [
      { op: "groups" },
      { op: "make_group", group: "mine" },
      { op: "group_add", group: "leads", who: "@elsewhere" },
      { op: "group_remove", group: "leads", who: "@elsewhere" },
      { op: "delete_group", group: "leads" },
    ]) {
      const editor = await as(w, EDITOR, rest);
      expect(editor.members).toEqual({ ok: false, message: expect.stringMatching(/owner/) });
      for (const accessToken of [OWNER_READONLY, OUTSIDER]) expect(await as(w, accessToken, rest)).toEqual({ members: null });
    }
    const personal = await w.post({ accessToken: OWNER, expectedWorkspaceId: w.workspaceId, op: "groups" });
    expect(personal.members).toEqual({ ok: false, message: expect.stringMatching(/shared workspaces/) });
    expect(await stateOf(w)).toEqual(before);
  });

  test("a missing group or who is the bare null; an unknown group and a bad label are refused in words", async () => {
    const w = await world();
    for (const rest of [{ op: "make_group" }, { op: "delete_group", group: " " }, { op: "group_add", group: "leads" }, { op: "group_remove", group: "leads", who: "" }]) {
      expect(await as(w, OWNER, rest)).toEqual({ members: null });
    }
    expect((await as(w, OWNER, { op: "delete_group", group: "ghosts" })).members).toEqual({ ok: false, message: expect.stringMatching(/no group called ghosts/) });
    expect((await as(w, OWNER, { op: "make_group", group: "bad name!" })).members).toEqual({ ok: false, message: expect.stringMatching(/^Names /) });
    expect((await stateOf(w)).named).toEqual([]);
  });
});
