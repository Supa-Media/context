/**
 * `POST /gateway/account/name`: the person's own name on their account, read or changed from their own chat with Tex
 * (`functions/accountName.ts`). `{ accessToken }` reads it; `{ accessToken, name }` sets it.
 *
 * Only a person's own texting grant reaches it, so a group chat can never rename anyone. Answers
 * `{ status: "done", name }`, `{ status: "refused" }`, `{ status: "invalid" }` or `{ status: "bad_request" }`.
 *
 * Their username (`functions/lib/usernameChange.ts`), on the same grant: `{ accessToken, check }` answers
 * `{ status: "done", name, username: { state, wanted, refusal } }`, changing nothing; `{ accessToken, username }`
 * changes it and answers `{ status: "done", username: state }`, or `{ status: "not_changed", refusal }` in words. The
 * gateway holds that call for the person's yes before it gets here (`apps/mcp/src/tools/irreversible.js`).
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import { cleanName } from "../../accountName";
import { toConvexError } from "../filesFns/operationErrors";
import { TEXTS_CLIENT_ID } from "../../textLinks";

/** The longest username the door passes on: far past any valid name, so a refusal is the shape check's. */
const MAX_USERNAME_FIELD = 80;

export async function gatewayAccountNameHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json({ status: "bad_request" });
  const fieldOf = (key: string): string | null | undefined => {
    if (body[key] === undefined) return undefined;
    const value = body[key];
    return typeof value === "string" && value.trim() !== "" && value.length <= MAX_USERNAME_FIELD ? value : null;
  };
  const username = fieldOf("username");
  const check = fieldOf("check");
  if (username === null || check === null) return json({ status: "invalid" });
  const hashedAccessToken = await hashToken(accessToken);
  const owner = await ctx.runQuery(internal.functions.accountName.textedOwner, { hashedAccessToken, ...(check === undefined ? {} : { check: check.trim() }) });
  if (owner === null) return json({ status: "refused" });
  if (username !== undefined) {
    try {
      const state = await ctx.runMutation(internal.functions.accountName.writeName, { userId: owner.userId, username: username.trim(), actorClientId: TEXTS_CLIENT_ID });
      // Ids only: never a name.
      console.log(JSON.stringify({ event: "account.username_changed_by_text", userId: owner.userId }));
      return json({ status: "done", username: state });
    } catch (error) {
      const { code, message } = toConvexError(error).data;
      return json({ status: "not_changed", refusal: { code, message } });
    }
  }
  if (body.name === undefined) return json({ status: "done", name: owner.name, ...(owner.username === undefined ? {} : { username: owner.username }) });
  const name = cleanName(body.name);
  if (name === null) return json({ status: "invalid" });
  await ctx.runMutation(internal.functions.accountName.writeName, { userId: owner.userId, name });
  // Ids only: never the name.
  console.log(JSON.stringify({ event: "account.name_set_by_text", userId: owner.userId }));
  return json({ status: "done", name });
}
