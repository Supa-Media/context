/**
 * The app's own token for a switched person, from the signed-in call to their object (`functions/agentGrant.ts`,
 * `lib/accessHandOff/objectMint.ts`), against the gateway's real door and a real person object. The mint asks who is
 * signed in and where their access is decided in one trip, and makes the grant and the door's ticket at the same time,
 * so these are the attacks that order could have opened. Every value is fake (example.com).
 *
 * Sabotage, each confirmed to fail a case here: answer `personOf({ signedIn })` without the session check; make the
 * ticket for the workspace asked for rather than the person's own; call the door before the grant is answered; make the
 * ticket only after the grant; answer a connection that is not the grant's; skip the revoke when the object refuses;
 * store or log the token itself.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { workspaceClient } from "../../mcp/src/workspaceStore/api.js";
import { ROW_KEYS } from "../../mcp/src/workspaceStore/access.js";
import { asUser, addMember, captureError, createUser, createWorkspace, errorCode, provenSessionFor, type TestConvex } from "./fixtures.helpers";
import { world as objectWorld } from "./workspaceObjectWorld.helpers";

type Sent = { url: string; headers: string; body: string };
type Session = { grantId: string; actorUserId: string; defaultWorkspaceId: string; workspaces: { workspaceId: string }[] } | null;
type Access = {
  pin(userId: string): Promise<unknown>;
  setHome(home: string): Promise<unknown>;
  reach: { put(rows: unknown[]): Promise<unknown>; remove(keys: string[], at: number): Promise<unknown> };
  connections: { revoke(grantId: string, at: number): Promise<unknown> };
  session(hash: string): Promise<Session>;
};

const PUT = "person.connections.put";
let logged: string[];
beforeEach(() => {
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Alice, switched, a member of a shared workspace of the owner's; Mallory's workspace, which she is not in. */
async function world() {
  const objects = await objectWorld();
  const { t, workspaceId: shared } = objects;
  const alice = await createUser(t, "console-mint-alice@example.com");
  const personal = await createWorkspace(t, alice, "console-mint-alice");
  const mallory = await createUser(t, "console-mint-mallory@example.com");
  const others = await createWorkspace(t, mallory, "console-mint-mallory");
  await addMember(t, shared, alice, "member");
  await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId: personal, home: "bucket", since: 0, personAccess: "object", personAccessSince: 0 }));
  const access = workspaceClient(objects.env as never, String(personal))!.access as unknown as Access;
  await access.pin(String(alice));
  await access.reach.put([
    { workspaceId: String(personal), slug: "console-mint-alice", kind: "personal", role: "owner", groups: [], at: 1 },
    { workspaceId: String(shared), slug: "object-push", kind: "shared", role: "member", groups: [], at: 1 },
  ]);
  await access.setHome("object");
  const sent: Sent[] = [];
  const through = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body == null ? "" : await new Response(init.body as BodyInit).text();
    sent.push({ url: String(url), headers: JSON.stringify([...new Headers(init.headers)]), body });
    return await through(url, { ...init, body });
  });
  const mint = (workspaceId: Id<"workspaces">) => asUser(t, alice).action(api.functions.agentGrant.mintConsoleGrant, { workspaceId });
  const sessionOf = async (token: string) => await access.session(await hashToken(token));
  return { ...objects, shared, alice, personal, mallory, others, access, sent, mint, sessionOf };
}

const grants = (t: TestConvex) => t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.clientId === "context_console"));
const tickets = (t: TestConvex) => t.run((ctx) => ctx.db.query("texStoreTickets").collect());

describe("a switched person's own token", () => {
  test("is kept by their object as the row the control plane holds, over one ticket and one door call", async () => {
    const { t, personal, shared, alice, sent, ops, mint, sessionOf } = await world();
    const minted = await mint(shared);
    const [grant] = await grants(t);
    expect(await sessionOf(minted.accessToken)).toMatchObject({ grantId: grant!._id, actorUserId: alice, defaultWorkspaceId: shared });
    expect(ops()).toEqual([PUT]);
    const { at: _sentAt, ...row } = (JSON.parse(sent[0]!.body) as { rows: Record<string, unknown>[] }).rows[0]!;
    const { at: _readAt, ...held } = (await t.query(internal.functions.accessConnections.connectionOf, { grantId: grant!._id })) as Record<string, unknown>;
    expect(row).toEqual(held);
    const made = await tickets(t);
    expect(made.map((ticket) => ticket.workspaceId)).toEqual([personal]);
  });

  test("never appears in a URL, a log, a request or a stored row: only its hash does", async () => {
    const { t, shared, sent, mint } = await world();
    const { accessToken } = await mint(shared);
    const secret = accessToken.split(".").at(-1)!;
    expect(secret.length).toBeGreaterThanOrEqual(43);
    const stored = await t.run(async (ctx) => JSON.stringify([await ctx.db.query("oauthGrants").collect(), await ctx.db.query("texStoreTickets").collect(), await ctx.db.query("auditEvents").collect()]));
    for (const place of [stored, logged.join("\n"), JSON.stringify(sent)]) expect(place).not.toContain(secret);
    expect(sent[0]!.body).toContain(await hashToken(accessToken));
    const ticket = (JSON.parse(sent[0]!.headers) as [string, string][]).find(([name]) => name === "x-workspace-ticket")![1];
    expect(sent[0]!.url).not.toContain(ticket);
    expect(logged.join("\n")).not.toContain(ticket);
    expect(stored).not.toContain(ticket);
  });

  test("stops at once when its grant is revoked, not at the token's expiry", async () => {
    const { shared, access, mint, sessionOf } = await world();
    const minted = await mint(shared);
    const session = await sessionOf(minted.accessToken);
    await access.connections.revoke(session!.grantId, Date.now());
    expect(minted.expiresAt).toBeGreaterThan(Date.now());
    expect(await sessionOf(minted.accessToken)).toBeNull();
  });

  test("is not given out, and its grant is revoked, when the object refuses it", async () => {
    const { t, shared, fail, mint } = await world();
    fail([PUT]);
    expect(errorCode(await captureError(() => mint(shared)))).toBe("CONNECTION_NOT_KEPT");
    expect((await grants(t)).map((grant) => grant.status)).toEqual(["revoked"]);
  });
});

describe("who may have one", () => {
  test("nobody without a live session: no grant, no ticket, no door call", async () => {
    const { t, alice, shared, calls } = await world();
    const sessionId = await provenSessionFor(t, alice);
    await t.run((ctx) => ctx.db.delete(sessionId));
    const ended = t.withIdentity({ subject: `${alice}|${sessionId}`, issuer: "https://test.invalid" });
    for (const caller of [t, ended]) {
      const error = await captureError(() => caller.action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: shared }));
      expect(errorCode(error)).toBe("NOT_AUTHENTICATED");
    }
    expect(await grants(t)).toEqual([]);
    expect(await tickets(t)).toEqual([]);
    expect(calls()).toBe(0);
  });

  test("not for a workspace they are not in: the ticket made meanwhile opens only their own object, and is never used", async () => {
    const { t, personal, others, calls, mint } = await world();
    expect(await captureError(() => mint(others))).toBeInstanceOf(Error);
    expect((await grants(t)).filter((grant) => grant.status === "active")).toEqual([]);
    expect((await tickets(t)).map((ticket) => [ticket.workspaceId, ticket.owners])).toEqual([[personal, [`person:${personal}`]]]);
    expect(calls()).toBe(0);
  });

  test("a member removed from the workspace: refused a new token, and the old one opens nothing on the next read", async () => {
    const { t, alice, shared, access, calls, mint, sessionOf } = await world();
    const { accessToken } = await mint(shared);
    expect(await sessionOf(accessToken)).not.toBeNull();
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceMembers").collect()) if (row.userId === alice && row.workspaceId === shared) await ctx.db.delete(row._id);
    });
    await access.reach.remove([ROW_KEYS.reach({ workspaceId: String(shared) })], 2);
    expect(await sessionOf(accessToken)).toBeNull();
    const before = calls();
    expect(await captureError(() => mint(shared))).toBeInstanceOf(Error);
    expect(calls()).toBe(before);
  });

  test("a token never reaches a workspace its person is not in", async () => {
    const { shared, personal, others, mint, sessionOf } = await world();
    const session = await sessionOf((await mint(shared)).accessToken);
    expect(session!.workspaces.map((row) => row.workspaceId).sort()).toEqual([String(personal), String(shared)].sort());
    expect(JSON.stringify(session)).not.toContain(String(others));
  });
});
