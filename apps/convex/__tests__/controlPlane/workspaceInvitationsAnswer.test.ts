/**
 * `/gateway/workspaces/invitations`: AN AGENT OFFERS A PERSON THE WORKSPACE
 * THEY WERE INVITED TO, AND ANSWERS FOR THEM ON THEIR YES (t116, "detect an
 * existing team workspace during onboarding": the invite path).
 *
 * What is proved here:
 *
 *  1. The list is the person's own pending invitations, by workspace handle,
 *     name, role and who invited them (SUPA-202, as the invitation email
 *     names them): never a token or anybody else in it.
 *  2. Join makes them a member through the app's own `joinByInvitation`,
 *     audited with the agent's client, and spends the invitation; decline
 *     spends it with no membership and no audit row.
 *  3. Only from the person's own personal workspace as its owner: a shared
 *     workspace's grant is refused in words, a read-only grant gets `null`.
 *  4. A slug they hold no invitation to answers the same words whether that
 *     workspace exists or not, and joins nothing.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   the route skipping its personal-owner check                       1
 *   `answerInvitation` ignoring `join` (always joins)                 1
 *   the list carrying `invitedBy` (before SUPA-202 widened it)        1
 *   the list keeping a workspace they are in already                  1
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { addMember, gatewayPost } from "../fixtures.helpers";
import { fixture } from "../files/fixtures.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const CLIENT = "mcp_client_invitations";
const OWNER = token("answers_owner");
const INVITEE = token("answers_invitee");
const INVITEE_READONLY = token("answers_invitee_ro");
const WRITE = ["context:read", "context:write"];

async function world() {
  const f = await fixture();
  const inviteeHome = await f.t.run(async (ctx) =>
    (await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", "elsewhere"))
      .unique())!._id,
  );
  await registerClient(f.t, CLIENT);
  const grant = (accessToken: string, userId: Id<"users">, workspaceId: Id<"workspaces">, scopes = WRITE) =>
    seedConnectedClient(f.t, { workspaceId, userId, clientId: CLIENT, accessToken, scopes });
  await grant(OWNER, f.owner, f.workspaceId, [...WRITE, "context:private"]);
  await grant(INVITEE, f.stranger, inviteeHome, [...WRITE, "context:private"]);
  await grant(INVITEE_READONLY, f.stranger, inviteeHome, ["context:read"]);
  return { ...f, inviteeHome };
}

type World = Awaited<ReturnType<typeof world>>;
const post = async (w: World, body: Record<string, unknown>) => bodyOf(await gatewayPost(w.t, "/gateway/workspaces/invitations", body));

/** A shared workspace the owner made, with the invitee's handle invited as a member. */
async function invitedTo(w: World, slug: string): Promise<Id<"workspaces">> {
  const made = await bodyOf(
    await gatewayPost(w.t, "/gateway/workspaces/create", {
      accessToken: OWNER,
      expectedWorkspaceId: w.workspaceId,
      slug,
      name: "Acme Studio",
      invitations: [{ invitee: "@elsewhere", role: "member" }],
    }),
  );
  expect(made).toMatchObject({ workspace: { ok: true, slug } });
  return await w.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", slug)).unique())!._id);
}

async function standing(w: World, workspaceId: Id<"workspaces">) {
  return await w.t.run(async (ctx) => {
    const member = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    const invitations = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "pending"))
      .collect();
    const audit = await ctx.db
      .query("auditEvents")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    return {
      stranger: member.find((row) => row.userId === w.stranger)?.role ?? null,
      pending: invitations.length,
      joined: audit.filter((a) => a.action === "member.joined").map((a) => [a.actorUserId, a.actorClientId]),
    };
  });
}

describe("/gateway/workspaces/invitations", () => {
  test("lists the person's own invitations by handle, name, role and who invited them, and nothing about who else is there", async () => {
    const w = await world();
    await invitedTo(w, "acme-studio");
    const inviter = await w.t.run(async (ctx) => (await ctx.db.get(w.owner))!);
    const body = await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome });
    expect(body).toEqual({ invitations: { ok: true, list: [{ slug: "acme-studio", name: "Acme Studio", role: "member", invitedBy: expect.any(String) }] } });
    // Who invited them, as the invitation email names them (SUPA-202): their name, else their @handle.
    const invitedBy = (body as { invitations: { list: { invitedBy: string }[] } }).invitations.list[0].invitedBy;
    if (typeof inviter.name === "string" && inviter.name.trim() !== "") expect(invitedBy).toBe(inviter.name.trim());
    else expect(invitedBy).toMatch(/^@/);
    // No token and no member: only the four fields above.
    expect(JSON.stringify(body)).not.toMatch(/token/i);
  });

  test("join makes them a member, audited with the agent's client, and the invitation is spent", async () => {
    const w = await world();
    const workspaceId = await invitedTo(w, "acme-join");
    const body = await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome, slug: "@acme-join", answer: "join" });
    expect(body).toEqual({ invitations: { ok: true, answered: "join", workspace: { slug: "acme-join", name: "Acme Studio", role: "member" } } });
    expect(await standing(w, workspaceId)).toEqual({ stranger: "member", pending: 0, joined: [[w.stranger, CLIENT]] });
    const after = await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome });
    expect(after).toEqual({ invitations: { ok: true, list: [] } });
  });

  test("a workspace they are in already is not offered, even with an invitation still waiting", async () => {
    const w = await world();
    const workspaceId = await invitedTo(w, "acme-in");
    await addMember(w.t, workspaceId, w.stranger, "member", w.owner);
    const body = await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome });
    expect(body).toEqual({ invitations: { ok: true, list: [] } });
  });

  test("decline spends it, joins nothing and writes no audit row", async () => {
    const w = await world();
    const workspaceId = await invitedTo(w, "acme-no");
    const body = await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome, slug: "acme-no", answer: "decline" });
    expect(body).toMatchObject({ invitations: { ok: true, answered: "decline" } });
    expect(await standing(w, workspaceId)).toEqual({ stranger: null, pending: 0, joined: [] });
  });

  test("a workspace they hold no invitation to reads the same whether it exists or not", async () => {
    const w = await world();
    await invitedTo(w, "acme-real");
    const uninvited = await post(w, { accessToken: OWNER, expectedWorkspaceId: w.workspaceId, slug: "acme-real", answer: "join" });
    const missing = await post(w, { accessToken: OWNER, expectedWorkspaceId: w.workspaceId, slug: "no-such-place", answer: "join" });
    expect(uninvited).toEqual({ invitations: { ok: false, message: expect.stringMatching(/no invitation/) } });
    expect(missing).toEqual(uninvited);
  });

  test("only from the person's own workspace with write: a shared one is refused, read-only is null", async () => {
    const w = await world();
    const workspaceId = await invitedTo(w, "acme-guard");
    const shared = await post(w, { accessToken: OWNER, expectedWorkspaceId: workspaceId });
    expect(shared).toEqual({ invitations: { ok: false, message: expect.stringMatching(/own workspace/) } });
    const readOnly = await post(w, { accessToken: INVITEE_READONLY, expectedWorkspaceId: w.inviteeHome, slug: "acme-guard", answer: "join" });
    expect(readOnly).toEqual({ invitations: null });
    expect((await standing(w, workspaceId)).stranger).toBeNull();
  });

  test("a slug without an answer, or an answer that is not join or decline, is the bare null", async () => {
    const w = await world();
    for (const extra of [{ slug: "acme" }, { answer: "join" }, { slug: "acme", answer: "maybe" }]) {
      expect(await post(w, { accessToken: INVITEE, expectedWorkspaceId: w.inviteeHome, ...extra })).toEqual({ invitations: null });
    }
  });
});
