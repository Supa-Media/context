/**
 * A reconnect never takes anything away (Billy's t123 pick, 2026-12-01;
 * `lib/googleConnect/narrowing.ts`, `googleNarrowing.ts`).
 *
 * Google's consent screen lets a person untick a box. On a reconnect, binding
 * that answer replaced the row's grant and quietly cost a product the account
 * had. Now the row keeps its grant, the new one binds nothing, and the row
 * says what Google left out. A first connect still binds whatever it got.
 *
 * Sabotage record (applied, run, observed failing, reverted):
 *  1. `exchangeAndBindGoogle` without the `keepRowIfNarrower` call → "a
 *     reconnect without Calendar keeps the row's grant ..." fails.
 *  2. `narrowedBy` ignoring the agent grant on an agent connect → "an agent
 *     connect counts what AI can do today" fails.
 *  3. `rowIsWorthKeeping` always true → "a row Google already stopped takes
 *     what the reconnect gives" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { decryptSecret, encryptSecret, requireKeyset } from "../../functions/lib/crypto";
import {
  CALENDAR_OWNED_READ_SCOPE,
  CALENDAR_OWNED_SCOPE,
  CALENDAR_WRITE_SCOPE,
  CHAT_READ_SCOPE,
  CHAT_SEND_SCOPE,
  CHAT_SPACES_READ_SCOPE,
  GMAIL_COMPOSE_SCOPE,
  GMAIL_SCOPES,
  IDENTITY_SCOPES,
} from "../../functions/lib/googleOAuth";
import { narrowedBy, rowIsWorthKeeping } from "../../functions/lib/googleConnect/narrowing";
import { asUser, seedGoogleConnection } from "../fixtures.helpers";
import { personalScenario } from "./fixtures.helpers";

const ACCOUNT = "example-google-account-id";
const GMAIL = [GMAIL_SCOPES[0], GMAIL_COMPOSE_SCOPE];
const CHAT = [CHAT_READ_SCOPE, CHAT_SPACES_READ_SCOPE, CHAT_SEND_SCOPE];
/** A row connected before 2026-11-27: the standard client, the broad calendar pair. */
const LEGACY = [...IDENTITY_SCOPES, ...GMAIL, CALENDAR_WRITE_SCOPE, ...CHAT];
/** Everything ticked on today's one consent screen. */
const EVERYTHING = [...IDENTITY_SCOPES, ...GMAIL, CALENDAR_OWNED_SCOPE, ...CHAT];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function base64url(value: object): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Google's token endpoint, answering with these scopes for the same account. */
function googleAnswers(scopes: readonly string[], refreshToken: string) {
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "standard-client.apps.googleusercontent.example");
  vi.stubEnv("GOOGLE_AGENT_OAUTH_CLIENT_ID", "agent-client.apps.googleusercontent.example");
  vi.stubEnv("GMAIL_CONNECT_ENABLED", "true");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) return new Response("{}", { status: 404 });
    const idToken = `${base64url({ alg: "none" })}.${base64url({ sub: ACCOUNT, email: "person@example.invalid", email_verified: false })}.sig`;
    return Response.json({
      access_token: "example-access-token-not-real",
      refresh_token: refreshToken,
      expires_in: 3600,
      scope: scopes.join(" "),
      id_token: idToken,
    });
  });
}

async function connectedRow(scopes: readonly string[], patch: Record<string, unknown> = {}) {
  const { t, owner, workspaceId } = await personalScenario();
  const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: owner, googleAccountId: ACCOUNT, refreshToken: "old-refresh-token" });
  await t.run((ctx) => ctx.db.patch(connectionId, { scopes: [...scopes], products: ["gmail", "calendar", "chat"], ...patch }));
  return { t, owner, workspaceId, connectionId };
}

async function reconnect(
  t: Awaited<ReturnType<typeof personalScenario>>["t"],
  workspaceId: Id<"workspaces">,
  owner: Id<"users">,
) {
  const encryptedVerifier = await encryptSecret("example-verifier", requireKeyset(), { workspaceId });
  await t.action(internal.functions.googleConnect.exchangeAndBindGoogle, {
    workspaceId,
    boundBy: owner,
    encryptedVerifier,
    code: "example-code",
    redirectUri: "https://app.context.invalid/connect/google",
    products: ["gmail", "calendar", "chat"],
    backfillDays: 0,
    folders: ["inbox"],
    attachmentMode: "metadata-only",
    attachmentRetentionDays: 30,
    client: "agent",
  });
}

async function refreshTokenOf(t: Awaited<ReturnType<typeof personalScenario>>["t"], connectionId: Id<"googleConnections">, workspaceId: Id<"workspaces">) {
  const row = await t.run((ctx) => ctx.db.get(connectionId));
  return { row, token: await decryptSecret(row!.encryptedRefreshToken, requireKeyset(), { workspaceId }) };
}

describe("a reconnect that comes back with less changes nothing", () => {
  test("a reconnect without Calendar keeps the row's grant, and the row says what Google left out", async () => {
    const { t, owner, workspaceId, connectionId } = await connectedRow(LEGACY);
    googleAnswers([...IDENTITY_SCOPES, ...GMAIL, ...CHAT], "narrow-refresh-token");
    await reconnect(t, workspaceId, owner);
    const { row, token } = await refreshTokenOf(t, connectionId, workspaceId);
    expect(token).toBe("old-refresh-token");
    expect(row!.scopes).toEqual(LEGACY);
    expect(row!.standardClient).toBeUndefined();
    expect(row!.agentGrant).toBeUndefined();
    expect(row!.narrowedConnect?.missing).toEqual([{ product: "calendar", reads: false }]);
    const [listed] = await asUser(t, owner).query(api.functions.googleConnect.listGoogleConnections, { workspaceId });
    expect(listed?.narrowed?.missing).toEqual([{ product: "calendar", reads: false }]);
  });

  test("a reconnect without Compose keeps the row's grant, and says only drafting was left out", async () => {
    const { t, owner, workspaceId, connectionId } = await connectedRow(LEGACY);
    googleAnswers([...IDENTITY_SCOPES, GMAIL_SCOPES[0], CALENDAR_OWNED_SCOPE, ...CHAT], "narrow-refresh-token");
    await reconnect(t, workspaceId, owner);
    const { row, token } = await refreshTokenOf(t, connectionId, workspaceId);
    expect(token).toBe("old-refresh-token");
    expect(row!.narrowedConnect?.missing).toEqual([{ product: "gmail", reads: true }]);
  });

  test("a reconnect with every box ticked binds as before, and clears the note", async () => {
    const { t, owner, workspaceId, connectionId } = await connectedRow(LEGACY, {
      narrowedConnect: { at: 1, missing: [{ product: "calendar", reads: false }] },
    });
    googleAnswers(EVERYTHING, "full-refresh-token");
    await reconnect(t, workspaceId, owner);
    const { row, token } = await refreshTokenOf(t, connectionId, workspaceId);
    expect(token).toBe("full-refresh-token");
    expect(row!.standardClient).toBe("agent");
    expect(row!.narrowedConnect).toBeUndefined();
  });

  test("a first connect still binds whatever Google gave", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await t.run(ctx => ctx.db.insert("phoneLinks", { userId: owner, phone: "+15555550144", linkedAt: 1 }));
    googleAnswers([...IDENTITY_SCOPES, GMAIL_SCOPES[0]], "first-refresh-token");
    await reconnect(t, workspaceId, owner);
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(job => job.name.includes("sendSignal")).map(job => job.args[0].signal)).toEqual([
      { signal: "gmailConnected", userId: owner, at: expect.any(Number) },
    ]);
    const rows = await t.run((ctx) => ctx.db.query("googleConnections").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.narrowedConnect).toBeUndefined();
    expect(await decryptSecret(rows[0]!.encryptedRefreshToken, requireKeyset(), { workspaceId })).toBe("first-refresh-token");
  });

  test("a row Google already stopped takes what the reconnect gives", async () => {
    const { t, owner, workspaceId, connectionId } = await connectedRow(LEGACY, { health: "reconnect_required", errorCode: "GOOGLE_REVOKED" });
    googleAnswers([...IDENTITY_SCOPES, ...GMAIL, ...CHAT], "narrow-refresh-token");
    await reconnect(t, workspaceId, owner);
    const { row, token } = await refreshTokenOf(t, connectionId, workspaceId);
    expect(token).toBe("narrow-refresh-token");
    expect(row!.narrowedConnect).toBeUndefined();
  });
});

describe("a grant Google cut short says what it left out", () => {
  test("a first connect without Calendar lists Calendar, and a working row lists nothing", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    googleAnswers([...IDENTITY_SCOPES, ...GMAIL, ...CHAT], "first-refresh-token");
    await reconnect(t, workspaceId, owner);
    const [row] = await asUser(t, owner).query(api.functions.googleConnect.listGoogleConnections, { workspaceId });
    expect(row?.syncStatus).toBe("reconnect_required");
    expect(row?.leftOut).toEqual(["calendar"]);
    const healthy = await connectedRow(LEGACY);
    const [listed] = await asUser(healthy.t, healthy.owner).query(api.functions.googleConnect.listGoogleConnections, { workspaceId: healthy.workspaceId });
    expect(listed?.leftOut).toBeUndefined();
  });
});

describe("what counts as less", () => {
  const row = (scopes: string[], agentScopes?: string[]) => ({
    products: ["gmail", "calendar", "chat"] as const,
    scopes,
    ...(agentScopes ? { agentGrant: { scopes: agentScopes } } : {}),
    health: "active",
  });

  test("moving between Calendar's scope pairs is not less", () => {
    expect(narrowedBy(row(LEGACY), EVERYTHING, true)).toEqual([]);
  });

  test("an agent connect counts what AI can do today", () => {
    // The row's own grant is the minimum; AI's agent grant has everything.
    const minimum = [...IDENTITY_SCOPES, CALENDAR_OWNED_READ_SCOPE];
    expect(narrowedBy(row(minimum, EVERYTHING), [...IDENTITY_SCOPES, ...GMAIL, CALENDAR_OWNED_SCOPE], true)).toEqual([
      { product: "chat", reads: false },
    ]);
    // A standard-client connect replaces only the row's own grant.
    expect(narrowedBy(row(minimum, EVERYTHING), minimum, false)).toEqual([]);
  });

  test("only a row whose grant still works is kept", () => {
    expect(rowIsWorthKeeping({ ...row(LEGACY), health: "reconnect_required", errorCode: "SCOPES_INCOMPLETE" })).toBe(true);
    expect(rowIsWorthKeeping({ ...row(LEGACY), health: "reconnect_required", errorCode: "GOOGLE_REVOKED" })).toBe(false);
    expect(rowIsWorthKeeping({ ...row(LEGACY), disconnectedAt: 1 })).toBe(false);
  });
});
