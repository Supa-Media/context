/**
 * The Lab's three questions from Tex's Worker, behind its own secret (`AGENT_WORKER_SECRET`; `functions/labWho.ts`):
 *
 *  - `POST /agent-texts/lab-who` `{ accessToken }` → `{ status: "ok", userId, handle, developer }` | `{ status: "refused" }`
 *  - `POST /agent-texts/lab-page` `{ accessToken }` → the developer's Tex page data, or `{ status: "refused" }`
 *  - `POST /agent-texts/lab-shared` `{ accessToken, said? }` → `{ status: "ok", chats }`, or `{ status: "refused" }`;
 *    `said` is the yeses Tex's Worker keeps (`[{ userId, sharedAt }]`, at most 500), counted in place of the table;
 *    `shares` is Tex's live dev shares (`[{ key, sharedAt, until }]`, at most 200), which replace `said` when sent
 *  - `POST /agent-texts/lab-tool-stats` `{ accessToken, days?, kind?, model? }` → `{ status: "ok", stats }` (the Lab's
 *    Tools tab, from the turn log kept here), or `{ status: "refused" }`
 *  - `POST /agent-texts/lab-tex-stats` `{ accessToken }` → `{ status: "ok", totals }` (tex_dev `tex_stats`'s chat
 *    totals, counted from the rows kept here, for a developer), or `{ status: "refused" }`; the figures and spend are
 *    Tex's Worker's own, read with its own analytics token
 *
 *  - `POST /agent-texts/lab-own-chat` `{ accessToken }` → `{ status: "ok", phone, personalWorkspaceId }` (the
 *    developer's own 1:1, for a Lab test chat run in Tex's Worker on their texting grant), `{ status: "not_found" }`
 *    with no linked number, or `{ status: "refused" }`
 *
 *  - `POST /agent-texts/lab-group-session` `{ accessToken, chat }` → `{ status: "ok", accessToken, slug, timeZone,
 *    handle, people, engagement... }` (a test text's own fifteen-minute grant in one of the developer's own group chats,
 *    `lib/textGroupLabSession.ts`), `{ status: "muted" }`, or `{ status: "refused" }` for anyone else and any other chat
 *
 *  - `POST /agent-texts/own-line` `{ accessToken }` → `{ status: "ok", userId, handle, phone }` for any live grant (the
 *    caller's own 1:1, for `manage tex_line`), `{ status: "not_found" }` with no linked number, or `{ status: "refused" }`
 *
 *  - `/agent-texts/onboarding` and `/agent-texts/lab-onboarding`: Tex onboarding metrics, registered from here
 *    (`./texOnboarding.ts`)
 *
 * Always 200 with a status, `bad_request` for a body without a token. The token is hashed here and the person is read
 * from its grant; nothing in the body names who acts, and nothing is logged.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { chatMint, notKept } from "../accessHandOff/chatMint";
import { json, stringField } from "../gatewayAuth";
import { TEXTS_GROUP_GRANT_TTL_MS } from "../../textGroups";
import { GROUP_KEY } from "../textGroupLabSession";
import { TEX_ONBOARDING_ROUTES } from "./texOnboarding";

async function hashedOf(body: Record<string, unknown>): Promise<string | null> {
  const accessToken = stringField(body, "accessToken");
  return accessToken === null ? null : await hashToken(accessToken);
}

export async function labWhoHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  if (body.chats === true) return json(await ctx.runQuery(internal.functions.labWho.chats, { hashedAccessToken }));
  return json(await ctx.runQuery(internal.functions.labWho.who, { hashedAccessToken }));
}

export async function labPageHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  return json(await ctx.runQuery(internal.functions.labWho.page, { hashedAccessToken }));
}

/** The most yeses one call may carry: the Lab's list reads at most this many (`lib/texLabShared.ts`). */
const MAX_SAID = 500;
const USER_ID = /^[a-z0-9]{1,64}$/;

/** Tex's own yeses, `[{ userId, sharedAt }]`, or null when none were sent; "bad" for anything else. */
export function saidOf(value: unknown): Array<{ userId: string; sharedAt: number }> | null | "bad" {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > MAX_SAID) return "bad";
  const said = value.map((entry) => entry as { userId?: unknown; sharedAt?: unknown });
  if (!said.every((e) => e !== null && typeof e === "object" && typeof e.userId === "string" && USER_ID.test(e.userId) && typeof e.sharedAt === "number" && Number.isFinite(e.sharedAt))) return "bad";
  return said.map((e) => ({ userId: e.userId as string, sharedAt: e.sharedAt as number }));
}

/** The most dev shares one call may carry: the Lab lists at most this many (`lib/texLabShared.ts` `MAX_SHARED_CHATS`). */
const MAX_SHARES = 200;
const SHARE_KEY = /^(?:u:[a-z0-9]{1,64}|[0-9a-f]{64})$/;

/**
 * Tex's live dev shares, `[{ key, sharedAt, until }]` (`lib/texLabShared.ts` `DevShare`), or null when none were sent;
 * "bad" for anything else. An empty list is a list: nothing is shared.
 */
export function sharesOf(value: unknown): Array<{ key: string; sharedAt: number; until: number }> | null | "bad" {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > MAX_SHARES) return "bad";
  const shares = value.map((entry) => entry as { key?: unknown; sharedAt?: unknown; until?: unknown });
  const good = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  if (!shares.every((e) => e !== null && typeof e === "object" && typeof e.key === "string" && SHARE_KEY.test(e.key) && good(e.sharedAt) && good(e.until))) return "bad";
  return shares.map((e) => ({ key: e.key as string, sharedAt: e.sharedAt as number, until: e.until as number }));
}

export async function labSharedHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  const said = saidOf(body.said);
  const shares = sharesOf(body.shares);
  if (said === "bad" || shares === "bad") return json({ status: "bad_request" });
  return json(await ctx.runQuery(internal.functions.labWho.shared, { hashedAccessToken, ...(said !== null ? { said } : {}), ...(shares !== null ? { shares } : {}) }));
}

export async function labToolStatsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  return json(await ctx.runQuery(internal.functions.labWho.toolStats, { hashedAccessToken, days: body.days, kind: body.kind, model: body.model }));
}

export async function labTexStatsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  if (!(await ctx.runQuery(internal.functions.labWho.isDeveloper, { hashedAccessToken }))) return json({ status: "refused" });
  const totals = await ctx.runQuery(internal.functions.texChatTotals.totals, {});
  return json({ status: "ok", totals });
}

export async function labOwnChatHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  return json(await ctx.runQuery(internal.functions.labWho.ownChat, { hashedAccessToken }));
}

export async function labGroupSessionHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  const chat = stringField(body, "chat");
  if (hashedAccessToken === null || chat === null || !GROUP_KEY.test(chat)) return json({ status: "bad_request" });
  const mint = await chatMint();
  const answer = await ctx.runMutation(internal.functions.labGroupSession.open, {
    hashedAccessToken,
    chat,
    secret: mint.args.secret,
    hashedLabToken: mint.args.hashedAccessToken,
    hashedRefreshToken: mint.args.hashedRefreshToken,
    expiresAt: Date.now() + TEXTS_GROUP_GRANT_TTL_MS,
  });
  if (answer?.status !== "ok") return json(answer);
  const { kept, ...said } = answer;
  const accessToken = await mint.token(ctx, kept);
  return accessToken === null ? notKept() : json({ ...said, accessToken });
}

export async function ownLineHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashedOf(body);
  if (hashedAccessToken === null) return json({ status: "bad_request" });
  return json(await ctx.runQuery(internal.functions.labWho.ownLine, { hashedAccessToken }));
}

/**
 * The Lab routes staging Tex may ask, for a named staging developer's own grant alone (`stagingBodyIsDeveloperOnly`'s
 * `accessToken` subject): each answers only about the token's own person. `lab-group-session` mints a test text's
 * grant in a group chat the developer is in, the chat's own reach and never more, as production's Lab does (Dev,
 * 2026-12-14: staging's Lab opens group test chats). Every other one stays closed to staging.
 */
export const STAGING_LAB_ROUTES: ReadonlySet<string> = new Set(["/agent-texts/lab-who", "/agent-texts/lab-own-chat", "/agent-texts/lab-group-session"]);

/** Registered together in `http.ts`, each behind the agent Worker's secret. */
export const LAB_WHO_ROUTES = [
  ["/agent-texts/lab-who", labWhoHandler],
  ["/agent-texts/lab-page", labPageHandler],
  ["/agent-texts/lab-shared", labSharedHandler],
  ["/agent-texts/lab-tool-stats", labToolStatsHandler],
  ["/agent-texts/lab-tex-stats", labTexStatsHandler],
  ["/agent-texts/lab-own-chat", labOwnChatHandler],
  ["/agent-texts/lab-group-session", labGroupSessionHandler],
  ["/agent-texts/own-line", ownLineHandler],
  // Tex onboarding metrics: a texter's setup steps and facts, and the Lab's onboarding counts (`./texOnboarding.ts`).
  ...TEX_ONBOARDING_ROUTES,
] as const;
