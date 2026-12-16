/**
 * `/gateway/workspaces/members`: AN OWNER MANAGES A SHARED WORKSPACE'S MEMBERS
 * THROUGH AN AGENT, WITH THE APP'S OWN HANDLERS (Agent parity, 2026-12-06;
 * `functions/gatewayMembers.ts`).
 *
 * What is proved here:
 *
 *  1. The owner lists who is in it and who is invited.
 *  2. The owner changes a member's role between editor and member, removes a
 *     member, and takes back a pending invitation, each audited with the
 *     agent's client; setting the role someone already has writes nothing.
 *  3. Owners and co-owners are never changed from here: the refusal names the
 *     app, and nothing is written.
 *  4. Only an owner: an editor is told so in words, a read-only grant and a
 *     outsider get the bare `null`; a personal workspace is refused.
 *  5. A malformed op, role or who is the bare `null`.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   the route skipping its owner check                               0
 *     (`owned()` in `gatewayMembers` still refuses: the route's check
 *     is the courtesy, the mutation's the control)
 *   ...and `owned()` checking nothing too                            1
 *     (list and cancel_invite leak; set_role and remove are still
 *     refused by the app's own handlers beneath)
 *   `change` letting an owner-role target through                    1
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

const CLIENT = "mcp_client_members";
const OWNER = token("members_owner");
const OWNER_READONLY = token("members_owner_ro");
const EDITOR = token("members_editor");
const OUTSIDER = token("members_outsider");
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
  // Somebody with a workspace of their own and nothing in this one.
  const outsider = await createUser(f.t, "outsider@example.invalid");
  await grant(OUTSIDER, outsider, await createWorkspace(f.t, outsider, "outsider"));

  // The route's answer, loosely typed: each test reads the fields it checks.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const post = async (body: Record<string, unknown>) => (await bodyOf(await gatewayPost(f.t, MEMBERS, body))) as { members: any };
  const made = await bodyOf(
    await gatewayPost(f.t, "/gateway/workspaces/create", { accessToken: OWNER, expectedWorkspaceId: f.workspaceId, slug: "crew", name: "Crew" }),
  );
  expect(made.workspace).toMatchObject({ ok: true, slug: "crew" });
  const crew = await f.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "crew")).unique())!._id);
  const coOwner = await createUser(f.t, "co@example.invalid");
  await addMember(f.t, crew, f.editor, "editor", f.owner);
  await addMember(f.t, crew, f.reader, "member", f.owner);
  // The stranger has a personal workspace, @elsewhere, so she is found by handle too.
  await addMember(f.t, crew, f.stranger, "member", f.owner);
  await addMember(f.t, crew, coOwner, "owner", f.owner);
  return { ...f, crew, coOwner, post };
}

type World = Awaited<ReturnType<typeof world>>;

async function stateOf(w: World) {
  return await w.t.run(async (ctx) => {
    const members = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", w.crew))
      .collect();
    const audit = await ctx.db
      .query("auditEvents")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", w.crew))
      .collect();
    const invitations = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace_status", (q) => q.eq("workspaceId", w.crew).eq("status", "pending"))
      .collect();
    return {
      roles: Object.fromEntries(members.map((m) => [m.userId, m.role])),
      changes: audit
        .filter((a) => ["member.role_changed", "member.removed", "invitation.revoked"].includes(a.action))
        .map((a) => [a.action, a.actorUserId, a.actorClientId]),
      pending: invitations.map((row) => row.invitee),
    };
  });
}

const as = (w: World, accessToken: string, rest: Record<string, unknown>) => w.post({ accessToken, expectedWorkspaceId: w.crew, ...rest });

describe("/gateway/workspaces/members", () => {
  test("the owner lists who is in it and who is invited", async () => {
    const w = await world();
    await gatewayPost(w.t, "/gateway/workspaces/invite", {
      accessToken: OWNER,
      expectedWorkspaceId: w.crew,
      invitations: [{ invitee: "ada@example.invalid", role: "member" }],
    });
    const body = await as(w, OWNER, { op: "list" });
    expect(body.members.ok).toBe(true);
    expect(body.members.people.find((p: { you: boolean }) => p.you).userId).toBe(w.owner);
    expect(body.members.people.map((p: { email?: string; role: string; owner: boolean; you: boolean }) => [p.email, p.role, p.owner, p.you])).toEqual([
      ["owner@example.invalid", "owner", true, true],
      ["editor@example.invalid", "editor", false, false],
      ["reader@example.invalid", "member", false, false],
      ["stranger@example.invalid", "member", false, false],
      ["co@example.invalid", "owner", false, false],
    ]);
    expect(body.members.people.find((p: { email?: string }) => p.email === "stranger@example.invalid").handle).toBe("elsewhere");
    expect(body.members.invitations).toEqual([{ invitee: "ada@example.invalid", role: "member" }]);
  });

  test("the owner changes a role by email, audited with the agent's client; the same role again writes nothing", async () => {
    const w = await world();
    const body = await as(w, OWNER, { op: "set_role", who: "Editor@Example.invalid", role: "member" });
    expect(body.members).toEqual({ ok: true, done: "role", who: "editor@example.invalid", role: "member" });
    const again = await as(w, OWNER, { op: "set_role", who: "editor@example.invalid", role: "member" });
    expect(again.members).toEqual({ ok: true, done: "unchanged", who: "editor@example.invalid", role: "member" });
    const state = await stateOf(w);
    expect(state.roles[w.editor]).toBe("member");
    expect(state.changes).toEqual([["member.role_changed", w.owner, CLIENT]]);
  });

  test("the owner removes a member by @handle, audited with the agent's client", async () => {
    const w = await world();
    const body = await as(w, OWNER, { op: "remove", who: "@elsewhere" });
    expect(body.members).toEqual({ ok: true, done: "removed", who: "@elsewhere" });
    const state = await stateOf(w);
    expect(state.roles[w.stranger]).toBeUndefined();
    expect(state.changes).toEqual([["member.removed", w.owner, CLIENT]]);
    const gone = await as(w, OWNER, { op: "remove", who: "@elsewhere" });
    expect(gone.members).toEqual({ ok: false, message: expect.stringMatching(/not in this workspace/) });
  });

  test("the owner takes a pending invitation back, once", async () => {
    const w = await world();
    await gatewayPost(w.t, "/gateway/workspaces/invite", {
      accessToken: OWNER,
      expectedWorkspaceId: w.crew,
      invitations: [{ invitee: "ada@example.invalid", role: "editor" }],
    });
    expect((await stateOf(w)).pending).toEqual(["ada@example.invalid"]);
    const body = await as(w, OWNER, { op: "cancel_invite", who: "ada@example.invalid" });
    expect(body.members).toEqual({ ok: true, done: "cancelled", who: "ada@example.invalid" });
    const state = await stateOf(w);
    expect(state.pending).toEqual([]);
    expect(state.changes).toEqual([["invitation.revoked", w.owner, CLIENT]]);
    const again = await as(w, OWNER, { op: "cancel_invite", who: "ada@example.invalid" });
    expect(again.members).toEqual({ ok: false, message: expect.stringMatching(/No invitation/) });
  });

  test("owners and co-owners stay in the app: refused in words, nothing written", async () => {
    const w = await world();
    const before = await stateOf(w);
    for (const rest of [
      { op: "remove", who: "co@example.invalid" },
      { op: "set_role", who: "co@example.invalid", role: "editor" },
      { op: "remove", who: "owner@example.invalid" },
      { op: "set_role", who: "owner@example.invalid", role: "member" },
    ]) {
      const body = await as(w, OWNER, rest);
      expect(body.members).toEqual({ ok: false, message: expect.stringMatching(/Context app/) });
    }
    expect(await stateOf(w)).toEqual(before);
  });

  test("only an owner: an editor is told so, a read-only grant and an outsider get null, a personal workspace is refused", async () => {
    const w = await world();
    await gatewayPost(w.t, "/gateway/workspaces/invite", {
      accessToken: OWNER,
      expectedWorkspaceId: w.crew,
      invitations: [{ invitee: "ada@example.invalid", role: "editor" }],
    });
    const before = await stateOf(w);
    for (const rest of [
      { op: "list" },
      { op: "remove", who: "reader@example.invalid" },
      { op: "set_role", who: "reader@example.invalid", role: "editor" },
      { op: "cancel_invite", who: "ada@example.invalid" },
    ]) {
      const editor = await as(w, EDITOR, rest);
      expect(editor.members).toEqual({ ok: false, message: expect.stringMatching(/owner/) });
      expect(editor.members.people).toBeUndefined();
    }
    for (const accessToken of [OWNER_READONLY, OUTSIDER]) {
      expect(await as(w, accessToken, { op: "remove", who: "reader@example.invalid" })).toEqual({ members: null });
    }
    const personal = await w.post({ accessToken: OWNER, expectedWorkspaceId: w.workspaceId, op: "list" });
    expect(personal.members).toEqual({ ok: false, message: expect.stringMatching(/personal workspace/) });
    expect(await stateOf(w)).toEqual(before);
  });

  test("a malformed op, role or who is the bare null", async () => {
    const w = await world();
    for (const rest of [
      { op: "delete_everyone" },
      { op: "remove" },
      { op: "remove", who: "  " },
      { op: "set_role", who: "reader@example.invalid", role: "owner" },
    ]) {
      expect(await as(w, OWNER, rest)).toEqual({ members: null });
    }
    const words = await as(w, OWNER, { op: "remove", who: "not a person!" });
    expect(words.members).toEqual({ ok: false, message: expect.stringMatching(/@handle or their email/) });
  });
});
