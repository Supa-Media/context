import type { MutationCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { revokeSharesAddressedTo, voidCapabilitiesAddressedTo } from "./addressedTo";
import { deleteAccountPhoto } from "../faces/people";
import { deleteUserPlaces } from "../places";
import { deleteTextLinksOf } from "../../textLinks";
import { deleteAccountTimeZoneOf } from "../routines/app";
import { deleteEmailProofRowsOf } from "../emailProof";
import { signalTex } from "../texCheckIn";
import { deleteBlocksOf } from "../blocks";
import { forgetGrantResolveCache } from "../controlPlane/grantCacheRows";

/**
 * Everything `deleteAccount` removes that is the person's rather than a
 * workspace's, once their memberships have been dealt with: shares addressed
 * to their verified email, their own name claims, their grants and parked
 * authorizations, their auth material, and finally the `users` row.
 */
export async function deletePersonalRows(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  // The address, which `deleteAccount` frees exactly as it frees a handle —
  // the `users` row goes below, and `resolveAddressedUser` then resolves the
  // address to whoever verifies it next. There is no claim date to pin an
  // email share against (`emailVerificationTime` is re-stamped on every
  // verifying sign-in), so unlike a handle this sweep is the whole control,
  // and the residue — a mailbox changing hands outside Context — is recorded
  // in `shares.ts` and pinned by a test rather than left to a comment.
  //
  // Unverified addresses are skipped because they are not identifiers:
  // `resolveAddressedUser` refuses them, so nothing was ever addressed here.
  const me = await ctx.db.get(userId);
  if (me?.email !== undefined && me.emailVerificationTime !== undefined) {
    await revokeSharesAddressedTo(ctx, "email", me.email.toLowerCase());
  }

  // Their other sign-in emails: each is an identifier like the main one, so
  // what was shared with it is revoked the same way, and the address is free
  // for whoever confirms it next. Codes and hand-offs waiting on them go too.
  const attached = await ctx.db
    .query("signInEmails")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of attached) {
    await revokeSharesAddressedTo(ctx, "email", row.email);
    await ctx.db.delete(row._id);
  }
  const emailCodes = await ctx.db
    .query("signInEmailCodes")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of emailCodes) await ctx.db.delete(row._id);
  const handOffs = await ctx.db
    .query("emailHandOffs")
    .withIndex("by_user", (q) => q.eq("fromUserId", userId))
    .collect();
  for (const row of handOffs) await ctx.db.delete(row._id);
  const archived = await ctx.db
    .query("archivedAccounts")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of archived) await ctx.db.delete(row._id);

  // The photo they chose to be drawn with, and its object in file storage.
  await deleteAccountPhoto(ctx, userId);

  // Where they were up to in the devlog: a number about them, nothing more.
  const devlogReads = await ctx.db
    .query("devlogReads")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of devlogReads) await ctx.db.delete(row._id);

  // The channel they signed up through (`signupChannels.ts`): a word about them, nothing more.
  const signupChannels = await ctx.db
    .query("signupChannels")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of signupChannels) await ctx.db.delete(row._id);

  // Their Tex onboarding events (`functions/texOnboarding.ts`): codes and times about them, nothing more.
  for (const kind of ["step", "connect", "fact"] as const) {
    const events = await ctx.db
      .query("texOnboardingEvents")
      .withIndex("by_user_kind_name", (q) => q.eq("userId", userId).eq("kind", kind))
      .collect();
    for (const row of events) await ctx.db.delete(row._id);
  }

  // When they last opened @shared: a time about them, nothing more.
  const sharedInboxReads = await ctx.db
    .query("sharedInboxReads")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of sharedInboxReads) await ctx.db.delete(row._id);

  // Their Privacy & feedback switches: three booleans and a time.
  const telemetryPreferences = await ctx.db
    .query("telemetryPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of telemetryPreferences) await ctx.db.delete(row._id);

  // Light, Dark or follow the device: one word and a time.
  const appearancePreferences = await ctx.db
    .query("appearancePreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of appearancePreferences) await ctx.db.delete(row._id);

  // The look of the live map: paper, pencil, names and motion, as switches and bounded numbers.
  const mapLookPreferences = await ctx.db
    .query("mapLookPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of mapLookPreferences) await ctx.db.delete(row._id);

  // That they skipped the phone step: a time.
  const phoneCheckSkips = await ctx.db
    .query("phoneCheckSkips")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of phoneCheckSkips) await ctx.db.delete(row._id);

  // How their own Tex talks: a few closed choices and a number.
  const texStylePreferences = await ctx.db
    .query("texStylePreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of texStylePreferences) await ctx.db.delete(row._id);

  // Joining from the calendar: addresses switched off and when to ask.
  const meetingJoinPreferences = await ctx.db
    .query("meetingJoinPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of meetingJoinPreferences) await ctx.db.delete(row._id);

  // Cloud transcription consent: a version and two times.
  const transcriptionConsents = await ctx.db
    .query("transcriptionConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of transcriptionConsents) await ctx.db.delete(row._id);

  // Spelling: on or off, a language, and the words they added.
  const spellingPreferences = await ctx.db
    .query("spellingPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of spellingPreferences) await ctx.db.delete(row._id);

  // Their yes to sharing finished conversations with Tex is Tex's, kept in Tex's object; with the account gone it names
  // nobody Tex can reach (Dev, 2026-11-30).

  // When they dismissed the early-beta notice: a time.
  const betaNoticeReads = await ctx.db
    .query("betaNoticeReads")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of betaNoticeReads) await ctx.db.delete(row._id);

  // Which in-app messages they answered, and when: labels and times.
  const messageReads = await ctx.db
    .query("messageReads")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of messageReads) await ctx.db.delete(row._id);

  // The phone they text the assistant from, and any code waiting to link one.
  await deleteTextLinksOf(ctx, userId);
  // What Tex's chats saved of their notes and reach, to start their next reply on, is outside this database.
  await signalTex(ctx, { signal: "forget", userId });

  // Account safety: emailed-code proofs, sign-in alerts, a paused phone, a
  // new email waiting out its seven days. Hashes, times and addresses.
  await deleteEmailProofRowsOf(ctx, userId);

  // The time zone their routines fall back to: one IANA name.
  await deleteAccountTimeZoneOf(ctx, userId);

  // What they pinned to Home and which folders they open: paths and counts.
  await deleteUserPlaces(ctx, userId);

  // Feature flag lists and tester groups they are on: ids and times.
  for (const table of ["featureFlagPeople", "testerGroupPeople"] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
  }

  // Their feedback receipts: ids and times, never a report's content.
  const feedbackReceipts = await ctx.db
    .query("feedbackReceipts")
    .withIndex("by_user_created", (q) => q.eq("userId", userId))
    .collect();
  for (const row of feedbackReceipts) await ctx.db.delete(row._id);

  // Reports they sent: their own words and ids.
  const reports = await ctx.db
    .query("contentReports")
    .withIndex("by_reporter", (q) => q.eq("reporterId", userId))
    .collect();
  for (const row of reports) await ctx.db.delete(row._id);

  // Who they blocked, and every block naming them: two ids and a time each.
  await deleteBlocksOf(ctx, userId);

  // The user's own name claims. Nothing writes a `kind: "user"` row today
  // (see functions/invitations.ts), so this is usually a no-op — but the
  // schema supports them and a claimed username must not outlive the person.
  const nameRows = await ctx.db
    .query("names")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of nameRows) {
    // Same rule as the workspace slugs below: a freed name inherits
    // nothing, so its pending invitations go before the row does.
    await voidCapabilitiesAddressedTo(ctx, row.name);
    await ctx.db.delete(row._id);
  }

  // Grants the user holds on *surviving* workspaces — a membership they gave
  // up above, or a co-owned context that lives on. The cascade already took
  // the ones on destroyed workspaces; this index walk is what makes revoking
  // the person's authority complete rather than incidental.
  // Saved workspace lists name this person's slugs and granted notes. The
  // grants below are deleted; lists written before `userId` was stored are
  // reached by the token hash, including a texting token a later mint replaced.
  await forgetGrantResolveCache(ctx, { userId });
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const grant of grants) {
    await forgetGrantResolveCache(ctx, { grantId: grant._id, hashedAccessToken: grant.hashedAccessToken });
    for (const earlier of await ctx.db.query("textsEarlierTokens").withIndex("by_grant", (q) => q.eq("grantId", grant._id)).collect()) {
      await forgetGrantResolveCache(ctx, { hashedAccessToken: earlier.hashedAccessToken });
      await ctx.db.delete(earlier._id);
    }
    await ctx.db.delete(grant._id);
  }

  // Computers the person paired into workspaces that live on: their grants go with the person.
  const machines = await ctx.db
    .query("texMachines")
    .withIndex("by_owner", (q) => q.eq("ownerId", userId))
    .collect();
  for (const machine of machines) {
    for (const chat of await ctx.db.query("texMachineChats").withIndex("by_machine", (q) => q.eq("machineId", machine._id)).collect()) await ctx.db.delete(chat._id);
    await ctx.db.delete(machine._id);
  }

  // Whether they ever used an AI client: one row, the invite card's answer.
  const agentUse = await ctx.db
    .query("agentUse")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of agentUse) await ctx.db.delete(row._id);

  // Parked authorization requests the person approved. `userId` here is a
  // field, not an index — the table is keyed by request id and code — but
  // rows live ten minutes and are swept hourly (see crons.ts), so the
  // unindexed walk is over a table that is small by construction, and an
  // approved-but-unredeemed code must not mint a grant for a deleted user.
  const authorizations = await ctx.db
    .query("oauthAuthorizations")
    .filter((q) => q.eq(q.field("userId"), userId))
    .collect();
  for (const authorization of authorizations) {
    await ctx.db.delete(authorization._id);
  }

  // Auth material, leaves first: each account's verification codes, then the
  // account; each session's refresh tokens, then the session. Order matters
  // only for legibility — everything commits in one transaction — but the
  // grouping mirrors how @convex-dev/auth keys the rows.
  const accounts = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
    .collect();
  for (const account of accounts) {
    const codes = await ctx.db
      .query("authVerificationCodes")
      .withIndex("accountId", (q) => q.eq("accountId", account._id))
      .collect();
    for (const code of codes) {
      await ctx.db.delete(code._id);
    }
    await ctx.db.delete(account._id);
  }
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect();
  for (const session of sessions) {
    const refreshTokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
      .collect();
    for (const token of refreshTokens) {
      await ctx.db.delete(token._id);
    }
    await ctx.db.delete(session._id);
  }

  // Finally, the person. `requireAuthId` proved the row existed moments ago,
  // but the guard keeps this safe against a concurrent deletion rather than
  // throwing over a row that is already gone.
  if ((await ctx.db.get(userId)) !== null) {
    await ctx.db.delete(userId);
  }
}
