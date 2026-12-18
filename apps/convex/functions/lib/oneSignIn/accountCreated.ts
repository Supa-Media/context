import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { scheduleSignupAlert } from "../../signupAlerts";
import { scheduleXConversion } from "../../xConversions";
import { scheduleMetaConversion } from "../../metaConversions";
import { scheduleSignupChannel } from "../../signupChannels";

/**
 * What a brand-new account sets off, once, in the transaction that made it: the staff signup alert, the X and Meta
 * account conversions, its sign-up channel, and founding Premium (scheduled, so nothing in it can fail a sign-in).
 * `auth.ts`'s `onUserCreated` and a Google account made without a phone (`functions/oneSignIn.ts`) both call it,
 * so the two can never drift apart. A phone-made account has its own copy in `phoneSignIn.newPhoneAccount`.
 */
export async function afterAccountCreated(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  await scheduleSignupAlert(ctx, { kind: "account", userId });
  await scheduleXConversion(ctx, { kind: "account", userId });
  await scheduleMetaConversion(ctx, { kind: "account", userId });
  await scheduleSignupChannel(ctx, userId);
  await ctx.scheduler.runAfter(0, internal.functions.foundingPremium.catchUp, {});
}
