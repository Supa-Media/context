/**
 * A switched person with the app's own token, against the gateway's real door and a real person object: what
 * `consoleMintDoor.test.ts` (the mint) and `consoleSignOut.test.ts` (its end) attack. Every value is fake.
 */

import { vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { workspaceClient } from "../../mcp/src/workspaceStore/api.js";
import { asUser, addMember, createUser, createWorkspace } from "./fixtures.helpers";
import { world as objectWorld } from "./workspaceObjectWorld.helpers";

type Sent = { url: string; headers: string; body: string };
type Session = { grantId: string; actorUserId: string; defaultWorkspaceId: string; workspaces: { workspaceId: string }[] } | null;
type Access = {
  pin(userId: string): Promise<unknown>;
  setHome(home: string): Promise<unknown>;
  reach: { put(rows: unknown[]): Promise<unknown>; remove(keys: string[], at: number): Promise<unknown> };
  connections: { put(rows: unknown[]): Promise<unknown>; revoke(grantId: string, at: number): Promise<unknown> };
  session(hash: string): Promise<Session>;
};

/** Alice, switched, a member of a shared workspace of the owner's; Mallory's workspace, which she is not in. */
export async function consoleWorld() {
  const objects = await objectWorld();
  const { t, workspaceId: shared } = objects;
  // Put on their objects by hand below, not by the run a new workspace starts, so a test counts only its own calls.
  const secret = process.env.GATEWAY_SECRET;
  delete process.env.GATEWAY_SECRET;
  const alice = await createUser(t, "console-mint-alice@example.com");
  const personal = await createWorkspace(t, alice, "console-mint-alice");
  const mallory = await createUser(t, "console-mint-mallory@example.com");
  const others = await createWorkspace(t, mallory, "console-mint-mallory");
  process.env.GATEWAY_SECRET = secret;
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
