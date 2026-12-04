/**
 * `POST /gateway/tex/lab-reach` `{ accessToken, owner }` → `{ status: "ok" | "refused" }`: whether the developer this
 * token belongs to may read one chat's history through the gateway's read-only Lab ledger door
 * (`apps/mcp/src/tools/texLabLedger.js`, for `tex_dev` in Tex's Worker). Yes only for an owner the Lab page shows them
 * (`labWho.reaches`): their own 1:1, a group chat they are in, or a chat shared with the developers.
 *
 * Every refusal is the same bytes: a dead token, a caller who is not a developer, an owner that does not exist and one
 * that is not theirs to read. The owner is only ever `{ person }` or `{ chat }`, each a bounded string. `said` is the
 * yeses Tex's Worker keeps (`[{ userId, sharedAt }]`, read by `saidOf`), counted instead of Convex's table since the
 * Tex/Context split (2026-11-30); `shares`, Tex's live dev shares (`sharesOf`), replace them when sent. Anything else
 * in the body is not read, and nothing is logged.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import { saidOf, sharesOf } from "./labWho";

const REFUSED = { status: "refused" } as const;
const OWNER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `{ person }` or `{ chat }`, exactly one, each a bounded id; null for anything else. */
export function labOwnerOf(value: unknown): { person: string } | { chat: string } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1) return null;
  const [key] = keys;
  const id = (value as Record<string, unknown>)[key];
  if (typeof id !== "string" || !OWNER_ID.test(id)) return null;
  if (key === "person") return { person: id };
  if (key === "chat") return { chat: id };
  return null;
}

export async function gatewayTexLabReachHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const owner = labOwnerOf(body.owner);
  const said = saidOf(body.said);
  const shares = sharesOf(body.shares);
  if (accessToken === null || owner === null || said === "bad" || shares === "bad") return json(REFUSED);
  try {
    return json(await ctx.runQuery(internal.functions.labWho.reaches, { hashedAccessToken: await hashToken(accessToken), owner, ...(said !== null ? { said } : {}), ...(shares !== null ? { shares } : {}) }));
  } catch {
    return json(REFUSED);
  }
}

/**
 * `POST /gateway/tex/lab-developer` `{ accessToken }` → `{ status: "ok" | "refused" }`: whether this token is a Tex
 * developer's, for the gateway's search bench door (`apps/mcp/src/searchBench/route.js`). It asked the Lab test chats'
 * `who` (`/gateway/tex/lab-sandbox`), which left with the test chats (2026-11-30), so every developer was refused
 * there. The same answer as `/agent-texts/lab-who`'s `developer` (`labWho.who`); a dead token, a caller who is not a
 * developer and a body without a token are the same refusal, and nothing is logged.
 */
export async function gatewayTexLabDeveloperHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json(REFUSED);
  try {
    const who = await ctx.runQuery(internal.functions.labWho.who, { hashedAccessToken: await hashToken(accessToken) });
    return json(who.status === "ok" && who.developer ? { status: "ok" } : REFUSED);
  } catch {
    return json(REFUSED);
  }
}

/**
 * `POST /gateway/tex/lab-all-chats` `{ accessToken }` → `{ status: "ok", owners, cut }` | `{ status: "refused" }`:
 * every Tex chat's ledger owner (`labWho.allChats`), for the gateway's counts-only door (`tools/texLabCounts.js`),
 * which reads each one and answers numbers only. Developers only; a dead token, a caller who is not a developer, a
 * body without a token and a failure are the same refusal, and nothing is logged.
 */
export async function gatewayTexLabAllChatsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json(REFUSED);
  try {
    return json(await ctx.runQuery(internal.functions.labWho.allChats, { hashedAccessToken: await hashToken(accessToken) }));
  } catch {
    return json(REFUSED);
  }
}
