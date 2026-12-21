import { v } from "convex/values";
import { type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { Doc, Id } from "../_generated/dataModel";
import { recordAudit } from "./lib/audit";
import { tryConsumeRateLimit } from "./lib/rateLimit";
import { isPhoneAdmitted } from "./lib/waitlist";
import { phoneSignInPaused } from "./lib/emailProof";
import { APP_REVIEW_PHONE } from "./lib/reviewerAccount";
import { attachedEmailsOf } from "./lib/signInEmails";
import { joinedThroughDomain, ownedPersonalWorkspace } from "./lib/accountSetup";
import { createWorkspaceHandler } from "./lib/workspaces/create";
import { catchUpFoundingPremium } from "./lib/billing/founding";
import { startTextedStorage } from "./lib/textSetup/storage";
import { newPhoneAccount, phoneHolder } from "./phoneSignIn";
import { scheduleSignInAlert } from "./signInAlerts";
import { isPhoneNumber, TEXTS_CLIENT_ID } from "./textLinks";
import { acceptPhoneInvitations } from "./lib/invitations/join";
import { clearTextingStopped } from "./lib/numberList";
import { cleanName, modelStep, nameFirstSetupOn, nameFirstStep, offer, setupAvailability, whereItStands, type NameFirstAnswer, type Said } from "./lib/textSetup/nameFirst";
import { recordOnboarding } from "./texOnboarding";

/**
 * Setting somebody up by text (Dev2, 2026-10-17: onboarding happens by text,
 * handle first). A phone let in off the waitlist is told "Text Tex and Tex
 * will set you up" (`waitlistText.ts`); until this, Tex answered it with the
 * sign-in link, because it had no account to answer from.
 *
 * A small fixed exchange, decided here and never by a model:
 *
 *  1. An unlinked phone that may be set up texts anything. Tex asks for the
 *     handle it wants, and an `asked` row remembers that it asked.
 *  2. The next text that is one word (`candidate`, cut out by the Worker) is
 *     checked as a handle with the app's own rules (`checkAvailability`:
 *     format, the reserved list in `lib/names.ts`, and whether it is free).
 *     A refusal says why, and Tex asks again.
 *  3. A good one makes, in one transaction: the account if the phone has none
 *     (as `signInUser` does for an admitted phone), the personal workspace
 *     through `createWorkspaceHandler`, the free managed bucket where this
 *     deployment offers it, and the phone's link. The five starting folders
 *     follow once the bucket answers (`lib/textSetup/layout.ts`). The next
 *     text is an ordinary linked session.
 *
 * ## Who may be set up
 *
 * The sending number is the identity (Tex's Worker answers only iMessage,
 * whose senders Apple authenticates, behind Linq's signature and Tex's
 * contact list). That is the same proof phone sign-in accepts, a code texted
 * to the number, and no more, so this makes exactly the accounts phone
 * sign-in would and nothing it would not:
 *
 *  - a phone nobody holds, only once staff let it in (`isPhoneAdmitted`);
 *  - a phone confirmed on an account (`phoneHolder`), only when that account
 *    owns no personal workspace yet, is not paused by "This wasn't me", and
 *    has no texting link to another number. Its emails are mailed, as for a
 *    phone sign-in.
 *
 * An account that already owns a personal workspace is never set up again
 * and never linked by this: it keeps the link-and-code flow, so a number
 * recycled by its carrier cannot start answering from somebody's notes. A
 * text never makes a second account for a held phone, and never links a
 * phone to any account but the one holding it. Anyone else gets `not_eligible`
 * and the Worker sends the sign-in link, as before.
 *
 * The message's words never reach here: only a single-word candidate does.
 *
 * ## Name first
 *
 * Where it is on and the Worker asks for it (`flow: "name"`), Tex asks for the
 * name first and suggests a handle from it (`lib/textSetup/nameFirst.ts`).
 * Then a short name, a yes or a six-digit code reach here too, each cut out
 * and held to its shape by the Worker and the route, still never the message.
 * Over SMS a picked handle waits for the code Tex texted the number, in either
 * exchange (`handleFirstOverSms`).
 */

/** How long an unanswered "what handle?" stands; a later text asks again. */
export const SETUP_ASK_TTL_MS = 24 * 60 * 60 * 1000;
/** Setup texts one phone may send per hour, handles tried included. */
const SETUP_TEXTS_PER_HOUR = 20;
const WINDOW_MS = 60 * 60 * 1000;
/** Longer than any name may be, so a long one is refused by the rules. */
const MAX_CANDIDATE = 64;

export const setupAnswerValidator = v.union(
  // `has_account`: the number is on an account that already owns a personal workspace, so it signs in once with the link
  // (Tex says so in those words; Billy and Architect, 2026-12-01). Every other refusal names no reason.
  v.object({ status: v.literal("not_eligible"), why: v.optional(v.literal("has_account")) }),
  v.object({ status: v.literal("ask") }),
  v.object({ status: v.literal("too_many") }),
  v.object({
    status: v.literal("rejected"),
    reason: v.string(),
    handle: v.optional(v.string()),
    suggested: v.optional(v.string()),
  }),
  // Name first (`lib/textSetup/nameFirst.ts`): ask the name, offer a handle from it, or (SMS) ask for the texted code.
  v.object({ status: v.literal("ask_name") }),
  v.object({ status: v.literal("suggest"), name: v.string(), suggested: v.optional(v.string()) }),
  v.object({ status: v.literal("confirm"), handle: v.string() }),
  v.object({
    status: v.literal("set_up"),
    handle: v.string(),
    storage: v.union(v.literal("on_the_way"), v.literal("none")),
    /** The account's name, when it has one, for the setup-done text (Sayo, through Billy, 2026-12-01). */
    name: v.optional(v.string()),
  }),
);
export type SetupAnswer = typeof setupAnswerValidator.type;

type Who = { kind: "new" } | { kind: "held"; userId: Id<"users"> };

/**
 * Whether `phone` may be set up by text, and as whom; `null` when it may not, and `"has_account"` when it may not
 * because its account already owns a personal workspace.
 */
async function whoMaySetUp(ctx: MutationCtx, phone: string): Promise<Who | "has_account" | null> {
  if (!isPhoneNumber(phone) || phone === APP_REVIEW_PHONE) return null;
  // Linked already (the session said otherwise only because it is paused).
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  // On the list by an app sign-in with no personal workspace yet (`lib/numberList.ts`): that account sets up here.
  if (link !== null && link.via !== "sign_in") return null;
  if (link !== null && (await ownedPersonalWorkspace(ctx, link.userId)) !== null) return "has_account";
  const holder = link?.userId ?? (await phoneHolder(ctx, phone));
  if (holder === null) return (await isPhoneAdmitted(ctx.db, phone)) ? { kind: "new" } : null;
  if (await phoneSignInPaused(ctx, holder)) return null;
  if ((await ownedPersonalWorkspace(ctx, holder)) !== null) return "has_account";
  const otherLink = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", holder))
    .first();
  if (otherLink !== null && otherLink.phone !== phone) return null;
  // `finishSetup`'s rule for someone who came in through a work domain: a
  // personal email first, so leaving that domain cannot strand the account.
  if ((await joinedThroughDomain(ctx, holder)) && (await attachedEmailsOf(ctx, holder)).length === 0) return null;
  return { kind: "held", userId: holder };
}

async function askedRow(ctx: MutationCtx, phone: string) {
  return await ctx.db
    .query("textSetups")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
}

/**
 * One texted step of setting up `phone`. Never throws for an answer, so a
 * rate-limit spend holds; a creation that fails rolls everything back and the
 * route says so.
 */
export const answerSetupText = internalMutation({
  args: {
    phone: v.string(),
    candidate: v.optional(v.string()),
    /**
     * The Worker words the name-first steps (`lib/textSetup/nameFirst.ts`); `model`: Tex's onboarding turn read the
     * text and sends exactly the name or the username it meant (`modelStep`).
     */
    flow: v.optional(v.union(v.literal("name"), v.literal("model"))),
    /** With `flow: "model"`: where setup stands, without acting or counting against the hour (the turn's signal). */
    peek: v.optional(v.boolean()),
    said: v.optional(
      v.object({
        word: v.optional(v.string()),
        name: v.optional(v.string()),
        introduced: v.optional(v.boolean()),
        yes: v.optional(v.boolean()),
        codeHash: v.optional(v.string()),
      }),
    ),
    /** The text came over SMS, so its words prove nothing about who sent it. */
    sms: v.optional(v.boolean()),
    /** Over SMS, the keyed hash of a fresh code the route minted, kept if a pick waits on it. */
    newCodeHash: v.optional(v.string()),
  },
  returns: setupAnswerValidator,
  handler: async (ctx, { phone, candidate, flow, peek, said, sms, newCodeHash }): Promise<SetupAnswer> => {
    const who = await whoMaySetUp(ctx, phone);
    if (who === null) return { status: "not_eligible" };
    if (who === "has_account") return { status: "not_eligible", why: "has_account" };
    if (flow === "model" && peek === true) return await modelFlow(ctx, phone, who, await askedRow(ctx, phone), Date.now(), {}, { sms: sms === true }, true);
    if (!(await tryConsumeRateLimit(ctx, { key: `texts.setup:${phone}`, limit: SETUP_TEXTS_PER_HOUR, windowMs: WINDOW_MS }))) {
      return { status: "too_many" };
    }

    const now = Date.now();
    const asked = await askedRow(ctx, phone);
    if (flow === "model") return await modelFlow(ctx, phone, who, asked, now, said ?? {}, { sms: sms === true, newCodeHash }, false);
    if (flow === "name" && nameFirstSetupOn()) {
      return await nameFirst(ctx, phone, who, asked, now, said ?? {}, { sms: sms === true, newCodeHash });
    }
    // Handle first over SMS: a picked handle waits on the code texted to the number, as name first's does
    // (production's first-text check, 2026-12-01: an SMS phone was asked for a handle and could never give one).
    if (sms === true) return await handleFirstOverSms(ctx, phone, who, asked, now, said ?? {}, newCodeHash);
    if (asked === null || asked.at + SETUP_ASK_TTL_MS <= now) {
      if (asked === null) await ctx.db.insert("textSetups", { stage: "asked", phone, at: now });
      else await ctx.db.patch(asked._id, { at: now });
      return { status: "ask" };
    }
    if (candidate === undefined) return { status: "rejected", reason: "not_a_handle" };

    const availability = await setupAvailability(ctx, candidate.slice(0, MAX_CANDIDATE));
    if (!availability.available) {
      return { status: "rejected", reason: availability.reason, handle: availability.normalized.slice(0, 40) };
    }
    return await setUp(ctx, phone, who, availability.normalized, asked._id);
  },
});

/**
 * Handle first over SMS. An SMS's sender can be faked, so its word alone never makes an account: the handle it
 * picks is held as `pending` and Tex texts the number a code (`nameFirstStep`'s handle step, which name first
 * uses the same way). Only the six digits coming back set it up.
 */
async function handleFirstOverSms(
  ctx: MutationCtx,
  phone: string,
  who: Who,
  asked: Doc<"textSetups"> | null,
  now: number,
  said: Said,
  newCodeHash: string | undefined,
): Promise<SetupAnswer> {
  if (asked === null || asked.at + SETUP_ASK_TTL_MS <= now) {
    const fresh = { stage: "asked" as const, phone, at: now, step: "handle" as const };
    if (asked === null) await ctx.db.insert("textSetups", fresh);
    else await ctx.db.replace(asked._id, fresh);
    return { status: "ask" };
  }
  // A row asked before this shipped has no step: it is at the handle.
  const step = await nameFirstStep(ctx, { ...asked, step: "handle" }, { ...said, yes: undefined }, { sms: true, newCodeHash });
  if (step.status !== "set_up_with") return step;
  return await setUp(ctx, phone, who, step.handle, asked._id);
}

async function nameFirst(
  ctx: MutationCtx,
  phone: string,
  who: Who,
  asked: Doc<"textSetups"> | null,
  now: number,
  said: Said,
  over: { sms: boolean; newCodeHash?: string },
): Promise<SetupAnswer> {
  if (asked === null || asked.at + SETUP_ASK_TTL_MS <= now) {
    const fresh = { stage: "asked" as const, phone, at: now, step: "name" as const };
    const rowId = asked === null
      ? await ctx.db.insert("textSetups", fresh)
      : (await ctx.db.replace(asked._id, fresh), asked._id);
    // A name Tex already has, or one the first text introduced ("I'm Ada"), skips the question.
    const known = who.kind === "held" ? cleanName((await ctx.db.get(who.userId))?.name) : undefined;
    const introduced = said.introduced === true ? cleanName(said.name) : undefined;
    const name = known ?? introduced;
    return name === undefined ? { status: "ask_name" } : await offer(ctx, rowId, name, now);
  }
  const step = await nameFirstStep(ctx, asked, said, over);
  if (step.status !== "set_up_with") return step;
  return await setUp(ctx, phone, who, step.handle, asked._id, step.name);
}

/**
 * Tex's onboarding turn (`lib/textSetup/nameFirst.ts` `modelStep`): a first text opens the row as name first does, a
 * peek says where it stands, and every other call does the one step the turn asked for.
 */
async function modelFlow(
  ctx: MutationCtx,
  phone: string,
  who: Who,
  asked: Doc<"textSetups"> | null,
  now: number,
  said: Said,
  over: { sms: boolean; newCodeHash?: string },
  peek: boolean,
): Promise<SetupAnswer> {
  let row = asked;
  if (row === null || row.at + SETUP_ASK_TTL_MS <= now) {
    const fresh = { stage: "asked" as const, phone, at: now, step: "name" as const };
    const rowId = row === null ? await ctx.db.insert("textSetups", fresh) : (await ctx.db.replace(row._id, fresh), row._id);
    // A name the account already has skips the question, as name first does.
    const known = who.kind === "held" ? cleanName((await ctx.db.get(who.userId))?.name) : undefined;
    if (known !== undefined) await offer(ctx, rowId, known, now);
    row = await ctx.db.get(rowId);
    if (row === null) return { status: "not_eligible" };
  }
  const step: NameFirstAnswer = peek ? whereItStands(row, now) : await modelStep(ctx, row, said, over);
  if (step.status !== "set_up_with") return step;
  return await setUp(ctx, phone, who, step.handle, row._id, step.name);
}

async function setUp(
  ctx: MutationCtx,
  phone: string,
  who: Who,
  handle: string,
  askedId: Id<"textSetups">,
  name?: string,
): Promise<SetupAnswer> {
  const userId = who.kind === "held" ? who.userId : await newPhoneAccount(ctx, phone, { signup: { via: "tex" } });
  // The name they texted, for an account that has none yet: the app's own `name`, as signing up there sets it.
  if (name !== undefined && !(await ctx.db.get(userId))?.name?.trim()) await ctx.db.patch(userId, { name });
  // A new account among the first hundred is granted founding Premium here,
  // not only by the walk `newPhoneAccount` schedules: the workspace below is
  // then Premium from its first moment (`createWorkspaceHandler`), so its
  // bucket starts once, as a founder's, and the first linked text is
  // answered. Left to the scheduled walk, the bucket started as a free one
  // and the walk's activation started a second provisioning beside it.
  if (who.kind === "new") await catchUpFoundingPremium(ctx);
  const user = await ctx.db.get(userId);
  const displayName = user?.name?.trim() || handle;
  const { workspaceId, slug } = await createWorkspaceHandler(ctx, userId, { slug: handle, displayName, kind: "personal" });
  const now = Date.now();
  // The number may be on the list already, by the sign-in that made the account (`lib/numberList.ts`): texting proved it too.
  const listed = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  if (listed === null) await ctx.db.insert("phoneLinks", { userId, phone, linkedAt: now, via: "text" });
  else if (listed.userId === userId) await ctx.db.patch(listed._id, { via: "text" });
  await clearTextingStopped(ctx, userId);
  // A workspace that invited this number from a Tex group chat is joined now: texting from it proved it.
  await acceptPhoneInvitations(ctx, userId, phone);
  await ctx.db.delete(askedId);
  // Tex onboarding metrics (`texOnboarding.ts`): the handle step, and the name step when the name was texted.
  await recordOnboarding(ctx, userId, { kind: "step", name: "handle", outcome: "done" }, now);
  if (name !== undefined) await recordOnboarding(ctx, userId, { kind: "step", name: "name", outcome: "done" }, now);

  // Every creation on the trail under the person who texted, through Tex.
  const actor = { workspaceId, actorUserId: userId, actorClientId: TEXTS_CLIENT_ID };
  if (who.kind === "new") {
    await recordAudit(ctx, { ...actor, action: "texts.setup.account_created", details: { phone: phone.slice(-4) } });
  }
  await recordAudit(ctx, { ...actor, action: "texts.setup.workspace_created", details: { slug } });
  await recordAudit(ctx, { ...actor, action: "texts.phone.linked", details: { via: "text_setup" } });
  // An account that existed hears about it at every email, as a phone sign-in does.
  if (who.kind === "held") await scheduleSignInAlert(ctx, userId, phone);

  const storage = await startTextedStorage(ctx, userId, workspaceId);
  const named = user?.name?.trim().slice(0, 60);
  return { status: "set_up", handle: slug, storage: storage ? "on_the_way" : "none", ...(named ? { name: named } : {}) };
}

/** Hourly: questions nobody answered, and layouts whose bucket never came. */
export const purgeTextSetups = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const stale = await ctx.db
      .query("textSetups")
      .withIndex("by_at", (q) => q.lte("at", Date.now() - SETUP_ASK_TTL_MS))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    return null;
  },
});
