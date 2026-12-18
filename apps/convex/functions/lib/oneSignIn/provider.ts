import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import { checkCode } from "../../phoneCodes";
import { normalizePhone } from "../phoneCheck";
import { APP_REVIEW_PHONE } from "../reviewerAccount";
import { hashOneTimeCode } from "../oneTimeCodes";
import { keyHashOf, oneSignInOn } from "./rules";

/**
 * The `google` credentials provider's `authorize` (`auth.ts`): finish a Google sign-in this browser started, with
 * the proof its row asks for. `{ g, key }` alone finishes only a row whose Google ID or Gmail already names one
 * account; a mailed code, a texted code or "I'm new" is checked in `functions/oneSignIn.ts`'s `finish`, which
 * re-reads the rules in the transaction that signs in. A texted code is checked here first, with the same
 * `spendCheck` guess limit and the same `checkCode` as signing in with a phone.
 */
export async function googleSignIn(ctx: ActionCtx, params: Record<string, unknown>): Promise<{ userId: Id<"users"> } | null> {
  if (!oneSignInOn()) return null;
  const { g, key } = params;
  if (typeof g !== "string" || typeof key !== "string" || key.length > 128) return null;
  const keyHash = await keyHashOf(key);
  let phone: string | undefined;
  if (params.phone !== undefined || params.code !== undefined) {
    if (typeof params.phone !== "string" || typeof params.code !== "string") return null;
    const normalized = normalizePhone(params.phone);
    const code = params.code.replace(/\s/g, "");
    if (normalized === null || normalized === APP_REVIEW_PHONE || !/^\d{6}$/.test(code)) return null;
    // The row must be this browser's before a guess is spent on the phone.
    if (!(await ctx.runQuery(internal.functions.oneSignIn.rowIsMine, { g, keyHash }))) return null;
    if (!(await ctx.runMutation(internal.functions.phoneSignIn.spendCheck, { phone: normalized }))) return null;
    if ((await checkCode(ctx, normalized, code)) !== "approved") return null;
    phone = normalized;
  }
  let emailCodeHash: string | undefined;
  if (params.emailCode !== undefined) {
    if (typeof params.emailCode !== "string") return null;
    const code = params.emailCode.replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) return null;
    emailCodeHash = await hashOneTimeCode("google-sign-in", code);
  }
  const userId = await ctx.runMutation(internal.functions.oneSignIn.finish, {
    g,
    keyHash,
    ...(phone === undefined ? {} : { phone }),
    ...(emailCodeHash === undefined ? {} : { emailCodeHash }),
    newAccount: params.newAccount === true,
  });
  return userId === null ? null : { userId };
}
