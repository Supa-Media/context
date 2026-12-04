// A mail join can be released (Grok Bot, 2026-12-04): a connection leaves a note's mail (`leaveMailbox`), a dead
// connection's join stops holding its name (`joinMailbox`, `joinIsDead`), and a bot set up again at a new card takes
// over the joins its earlier card left under its mail name (`handOverBotJoins`). Proves: leaving frees the name and is
// idempotent and touches only the caller's own joins; a revoked, client-less or removed-member connection no longer
// answers name_taken while a live one still does; a hand-over moves only joins under that one name held by the bot's
// earlier logins or by dead connections, keeps the same person's other live login's and an unbound agent's, and is
// refused to a plain member.
import { describe, expect, test } from "vitest";
import { addMember, gatewayPost } from "../fixtures.helpers";
import {
  ACCESS_A,
  ACCESS_A_SIBLING,
  ACCESS_B,
  CLIENT_B,
  bodyOf,
  removeMembership,
  seedConnectedClient,
  token,
  twoConnectedTenants,
} from "../controlPlane/fixtures.helpers";

type Mailbox = { mailboxId: string; workspaceId: string; path: string; name: string; readThrough: string | null };
type Tenants = Awaited<ReturnType<typeof twoConnectedTenants>>;

const BOB_IN_ALFA = token("bob_in_alfa");

async function join(t: Tenants["t"], accessToken: string, body: Record<string, unknown>) {
  return (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken, ...body }))) as { mailbox?: Mailbox; error?: string };
}
async function leave(t: Tenants["t"], accessToken: string, body: Record<string, unknown>) {
  return (await bodyOf(await gatewayPost(t, "/gateway/mail/leave", { accessToken, ...body }))) as { left?: string[]; error?: string };
}
async function handOver(t: Tenants["t"], accessToken: string, body: Record<string, unknown>) {
  return (await bodyOf(await gatewayPost(t, "/gateway/mail/hand-over", { accessToken, ...body }))) as { moved?: number; error?: string };
}
async function get(t: Tenants["t"], accessToken: string, mailboxId: string) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken, mailboxId }))) as { mailbox: Mailbox | null }).mailbox;
}

/** Bob as a member of Alice's workspace, with a connection there of his own (a bot's earlier login). */
async function bobInAlfa(tenants: Tenants, role: "editor" | "member" = "editor") {
  await addMember(tenants.t, tenants.aliceWs, tenants.bob, role);
  return await seedConnectedClient(tenants.t, { workspaceId: tenants.aliceWs, userId: tenants.bob, clientId: CLIENT_B, accessToken: BOB_IN_ALFA });
}

describe("leaving a note's mail", () => {
  test("leave removes the caller's own join, frees the name, and leaving again is harmless", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const { mailbox } = await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    expect(await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "urkel" })).toEqual({ error: "name_taken" });
    expect(await leave(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md" })).toEqual({ left: ["urkel"] });
    expect(await get(t, ACCESS_A, mailbox!.mailboxId)).toBeNull();
    expect(await leave(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md" })).toEqual({ left: [] });
    expect((await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "urkel" })).mailbox?.name).toBe("urkel");
  });

  test("leave takes only the caller's own joins, and only the name it names", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "lead" });
    await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "builder" });
    const sibling = await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "reviewer" });
    expect(await leave(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "lead" })).toEqual({ left: [] });
    expect(await leave(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "builder" })).toEqual({ left: ["builder"] });
    expect(await leave(t, ACCESS_B, { workspaceId: aliceWs, path: "n.md" })).toEqual({ left: [] });
    const names = (await t.run((ctx) => ctx.db.query("noteMailboxes").collect())).map((row) => row.name).sort();
    expect(names).toEqual(["lead", "reviewer"]);
    expect(await get(t, ACCESS_A_SIBLING, sibling.mailbox!.mailboxId)).not.toBeNull();
    expect(await leave(t, token("nobody"), { workspaceId: aliceWs, path: "n.md" })).toEqual({ error: "refused" });
  });
});

describe("a dead connection's join no longer holds its name", () => {
  test("a revoked connection's join is dropped and the name goes to the new one", async () => {
    const { t, aliceWs, grantA } = await twoConnectedTenants();
    const old = await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    await t.run((ctx) => ctx.db.patch(grantA, { status: "revoked", revokedAt: Date.now() }));
    const fresh = await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    expect(fresh.mailbox?.name).toBe("urkel");
    expect(fresh.mailbox?.mailboxId).not.toBe(old.mailbox?.mailboxId);
    expect((await t.run((ctx) => ctx.db.query("noteMailboxes").collect())).map((row) => row.mailboxId)).toEqual([fresh.mailbox!.mailboxId]);
  });

  test("a connection whose person left the workspace, or whose client is gone, no longer holds the name", async () => {
    const tenants = await twoConnectedTenants();
    const { t, aliceWs, bob } = tenants;
    await bobInAlfa(tenants);
    await join(t, BOB_IN_ALFA, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    await removeMembership(t, aliceWs, bob);
    expect((await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "urkel" })).mailbox?.name).toBe("urkel");

    await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "m.md", name: "lead" });
    await t.run(async (ctx) => {
      const client = await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", "mcp_client_alpha_sibling")).unique();
      await ctx.db.delete(client!._id);
    });
    expect((await join(t, ACCESS_A, { workspaceId: aliceWs, path: "m.md", name: "lead" })).mailbox?.name).toBe("lead");
  });

  test("a live connection still holds its name, even with its access token past its hour", async () => {
    const { t, aliceWs, grantA } = await twoConnectedTenants();
    await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    await t.run((ctx) => ctx.db.patch(grantA, { accessTokenExpiresAt: Date.now() - 1 }));
    expect(await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "urkel" })).toEqual({ error: "name_taken" });
    expect(await t.run((ctx) => ctx.db.query("noteMailboxes").collect())).toHaveLength(1);
  });
});

describe("a bot set up again at a new card takes over its earlier card's joins", () => {
  test("another person's joins under the bot's mail name move to the new login, read marks kept", async () => {
    // A bot moved between two people's cards: its earlier login (Bob's) joined two notes as "urkel"; its new one is Alice's.
    const tenants = await twoConnectedTenants();
    const { t, aliceWs } = tenants;
    const bobGrant = await bobInAlfa(tenants);
    const first = await join(t, BOB_IN_ALFA, { workspaceId: aliceWs, path: "areas/design/mail/urkel.md", name: "urkel" });
    await join(t, BOB_IN_ALFA, { workspaceId: aliceWs, path: "areas/ui/mail/urkel.md", name: "urkel" });
    await join(t, BOB_IN_ALFA, { workspaceId: aliceWs, path: "areas/ui/mail/urkel.md", name: "muse" });
    expect(await join(t, ACCESS_A, { workspaceId: aliceWs, path: "areas/design/mail/urkel.md", name: "urkel" })).toEqual({ error: "name_taken" });

    // A live connection the workspace's object has not bound as this bot is an agent that shares the name: it keeps it.
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel" })).toEqual({ moved: 0 });
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel", fromGrants: [bobGrant] })).toEqual({ moved: 2 });
    const again = await join(t, ACCESS_A, { workspaceId: aliceWs, path: "areas/design/mail/urkel.md", name: "urkel" });
    expect(again.mailbox?.mailboxId).toBe(first.mailbox?.mailboxId);
    expect(again.mailbox?.readThrough).toBe(first.mailbox?.readThrough);
    // The earlier login no longer reaches it, and another bot's join on the same note is still its own.
    expect(await get(t, BOB_IN_ALFA, first.mailbox!.mailboxId)).toBeNull();
    expect(await join(t, ACCESS_A, { workspaceId: aliceWs, path: "areas/ui/mail/urkel.md", name: "muse" })).toEqual({ error: "name_taken" });
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel", fromGrants: [bobGrant] })).toEqual({ moved: 0 });
  });

  test("the same person's other live login keeps its joins; a dead one's are taken", async () => {
    const { t, aliceWs, grantASibling } = await twoConnectedTenants();
    await join(t, ACCESS_A_SIBLING, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel", fromGrants: [grantASibling] })).toEqual({ moved: 0 });
    await t.run((ctx) => ctx.db.patch(grantASibling, { status: "revoked", revokedAt: Date.now() }));
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel" })).toEqual({ moved: 1 });
  });

  test("a plain member, another workspace, a roster name or a stranger is refused alike", async () => {
    const tenants = await twoConnectedTenants();
    const { t, aliceWs, bobWs } = tenants;
    await bobInAlfa(tenants, "member");
    await join(t, ACCESS_A, { workspaceId: aliceWs, path: "n.md", name: "urkel" });
    expect(await handOver(t, BOB_IN_ALFA, { workspaceId: aliceWs, name: "urkel" })).toEqual({ error: "refused" });
    expect(await handOver(t, ACCESS_A, { workspaceId: bobWs, name: "urkel" })).toEqual({ error: "refused" });
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "urkel", fromGrants: "all" })).toEqual({ error: "refused" });
    expect(await handOver(t, ACCESS_A, { workspaceId: aliceWs, name: "tex" })).toEqual({ error: "refused" });
    expect(await handOver(t, token("nobody"), { workspaceId: aliceWs, name: "urkel" })).toEqual({ error: "refused" });
    expect((await t.run((ctx) => ctx.db.query("noteMailboxes").collect())).map((row) => row.grantId)).toEqual([tenants.grantA]);
  });
});
