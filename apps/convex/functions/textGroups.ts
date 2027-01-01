import { v, type Infer } from "convex/values";
import { internalQuery, type MutationCtx } from "../_generated/server";
import { internalMutation, internalMutationUnlessNarrows } from "./lib/rowWatch/mutations";
import type { Doc, Id } from "../_generated/dataModel";
import { phoneSignInPaused } from "./lib/emailProof";
import { recordAudit } from "./lib/audit";
import { SCOPE_READ, SCOPE_WRITE, clampScopes, hasOperationScope } from "./lib/consentScopes";
import { hashToken } from "./lib/crypto";
import { texUpdatesValidator, type TexUpdates } from "./lib/texInstructions";
import { accountTimeZone } from "./lib/routines/access";
import { effectiveTimeZone } from "./lib/routines/model";
import { isPhoneNumber, personalWorkspaceOf } from "./textLinks";
import { clearGuests, guestLabel, mayOpenToGuests } from "./lib/textGroupGuests";
import { homeOnlyTurn } from "./lib/textGroupHomeOnly";
import { inviteEveryone, invitedChat, type InvitedChat } from "./lib/textGroupInvited";
import { cleanAddress, cleanShareQuery, askerMailNamed, mailSharesNamed, shareMail, unshareMail } from "./lib/textGroupMail";
import { calendarSharesNamedForToken } from "./lib/textGroupCalendar";
import { armChatLook } from "./lib/textGroupLooks";
import { muteChat, setSpeaksUp, speaksUpOf, unmuteChat } from "./lib/texChatRules";
import { ensureGroupClient } from "./lib/textGroupClient";
import { ensureChatHome, madeHomeValidator, type MadeHome } from "./lib/textGroupHome";
import { applyGone, applyList, namesOnTurn, type Found } from "./lib/chatRoster";
import { keepEarlierToken } from "./lib/controlPlane/earlierTokens";
import { sponsorOf } from "./lib/textGroupUsage";
import { textTokensAfter } from "./lib/groupTexter";
import { chatPerson, handleOf, isEmailHandle, linkedUser } from "./lib/textGroupAccounts";
import { chatKey, heldBy, keptChatValidator, type ChatKey, type KeptChat } from "./lib/accessHandOff/chatConnection";
import { keptChat } from "./lib/accessHandOff/chatRows";
import { chatWorkspace, reachOf } from "./lib/textGroupReach";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { devShareOf } from "./lib/texLabShared";

/**
 * Tex in an iMessage group chat: who is in it, and what it reaches.
 *
 * Decided by the owner on 2026-10-20 and changed on 2026-10-31 (`docs/decisions/texting-assistant.md`):
 *
 * - **Everyone counts, or nobody does.** Every participant but the line the message arrived on must be a phone linked
 *   by code (`phoneLinks`), with texting not paused, for the chat to reach any workspace. One number that isn't, and
 *   the chat is answered from its home alone.
 * - **No chat is bound to a workspace** ("Tex, use @slug" and the choose-a-workspace prompt are gone). Its reach is
 *   every shared workspace all its account holders are live members of, worked out each turn and re-read on every
 *   request (`lib/textGroupReach.ts`): the grant is minted on the pinned workspace for the chat's sponsor, carries
 *   `texGroup.reach`, and a tool call names one workspace by `context: "@slug"`. Never a personal workspace, never the
 *   pin, and at the lowest role among the chat's people.
 * - **The grant reads at team tier and names nobody.** No `context:private`, no granted names in reach, and a note any
 *   one of them couldn't open is not reachable, whoever tagged Tex.
 * - The person who tagged Tex is the acting identity for their own accounts; every turn is metered to the sponsor.
 * - **Homes, not guest mode** (the owner, 2026-10-31; `lib/textGroupHomeOnly.ts`): a guest who tags Tex is answered
 *   from the chat's home in the pinned workspace. Guest mode (2026-10-25) is retired.
 * - **Invited family** (the owner, 2026-10-27; `lib/textGroupInvited.ts`):
 *   "Tex, add everyone here to @slug" from an owner of a shared workspace
 *   invites each person in the chat by number, and a pending phone invitation
 *   counts as membership in the chat, so it works on the whole workspace. This is the one thing that still names a
 *   workspace for a chat (`textGroups.workspaceId`, deprecated otherwise).
 *
 * The participant list is never stored: it arrives with each message (the
 * Worker sends the union of the webhook's list and Sendblue's own), and is
 * resolved again each time. The chat is named by a hash of its line and id.
 */

export const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
export const TEXTS_GROUP_CLIENT_NAME = "Tex (group chats)";
/** A group grant only has to outlast one answer, like a text's. */
export const TEXTS_GROUP_GRANT_TTL_MS = 15 * 60 * 1000;
/** Most people a chat may have for Tex to answer in it. Sendblue's groups take 25. */
export const MAX_GROUP_PARTICIPANTS = 32;
/** The longest workspace slug a command may name. */
const MAX_SLUG = 64;

/** How much Tex joins in a group (`textGroups.engagement`); the contract's closed set. */
export const ENGAGEMENT_STYLES = ["quiet", "attentive", "followAlong", "helpful"] as const;
export type Engagement = (typeof ENGAGEMENT_STYLES)[number];
const engagementValidator = v.union(v.literal("quiet"), v.literal("attentive"), v.literal("followAlong"), v.literal("helpful"));

type ChatSettings = { engagement?: Engagement; engagementChosen: boolean; instructions?: string; updates?: TexUpdates };

/**
 * What the Worker is told about how Tex acts in a chat (`lib/texChatRules.ts`; `docs/decisions/texting-assistant.md`): when it speaks
 * up (`engagement`, never `off`, which answers `muted`) and whether anyone chose it, and the chat's own instructions and
 * progress updates.
 */
export function engagementOf(chat: Doc<"textGroups">): ChatSettings {
  const level = speaksUpOf(chat);
  return {
    ...(level === undefined || level === "off" ? { engagementChosen: level === "off" } : { engagement: level, engagementChosen: true }),
    
    ...(chat.instructions ? { instructions: chat.instructions } : {}),
    ...(chat.updates ? { updates: chat.updates } : {}),
  };
}

const commandValidator = v.union(
  v.object({ kind: v.literal("stop") }),
  v.object({ kind: v.literal("start") }),
  /** "Tex, be quiet" (Dev2, 2026-11-01): a level, not off. */
  v.object({ kind: v.literal("speaks_up"), level: engagementValidator }),
  v.object({ kind: v.literal("invite"), slug: v.string(), role: v.optional(v.union(v.literal("editor"), v.literal("member"))) }),
  v.object({ kind: v.literal("share_mail"), address: v.string(), query: v.optional(v.string()) }),
  v.object({ kind: v.literal("unshare_mail"), address: v.optional(v.string()) }),
);

/** The app's own word on who is in the chat (`lib/chatRoster.ts`): its whole list and when it was read, or who it said went. */
const rosterValidator = v.union(
  v.object({ readAt: v.number(), listed: v.array(v.string()), look: v.optional(v.boolean()) }),
  v.object({ gone: v.array(v.object({ address: v.string(), at: v.number() })) }),
);

export const groupAnswerValidator = v.union(
  /** The roster form alone: how many names and kept numbers came off, or would (`look`). */
  v.object({
    status: v.literal("roster"),
    outcome: v.union(v.literal("applied"), v.literal("unsure"), v.literal("older"), v.literal("none")),
    people: v.number(),
    numbers: v.number(),
  }),
  v.object({ status: v.literal("refused") }),
  v.object({ status: v.literal("muted") }),
  v.object({ status: v.literal("stopped") }),
  v.object({ status: v.literal("started") }),
  /** A level set by its words ("Tex, be quiet"); `by` names who. */
  v.object({ status: v.literal("speaks_up"), level: engagementValidator, by: v.string() }),
  v.object({ status: v.literal("unknown_sender"), tell: v.boolean() }),
  v.object({ status: v.literal("no_shared") }),
  /** "Tex, add everyone here to @slug" from someone who isn't an owner there, or a name no workspace has: one answer. */
  v.object({ status: v.literal("not_allowed"), slug: v.string() }),
  /** "Tex, add everyone here to @slug": how many people here were invited, as what (`lib/textGroupInvited.ts`). */
  v.object({ status: v.literal("invited"), slug: v.string(), count: v.number(), role: v.string() }),
  /** A mailbox shared with the chat, or the sender's shares ended (`lib/textGroupMail.ts`); refused is one answer for every reason. */
  v.object({ status: v.literal("mail_shared"), address: v.string(), narrowed: v.boolean() }),
  v.object({ status: v.literal("mail_unshared"), count: v.number() }),
  v.object({ status: v.literal("mail_refused") }),
  v.object({
    status: v.literal("ready"),
    slug: v.string(),
    intro: v.boolean(),
    /** Deprecated: always false. A chat is no longer bound to a workspace (2026-10-31). */
    bound: v.boolean(),
    /** The slugs of the shared workspaces the chat reaches this turn, by name: none when anyone here has no account. */
    reach: v.optional(v.array(v.string())),
    /** Who keeps the chat from each shared workspace its asker and sponsor share, and why (`lib/textGroupBlockers.ts`). */
    blocked: v.optional(v.array(v.object({ slug: v.string(), who: v.string(), why: v.union(v.literal("not_member"), v.literal("no_account")) }))),
    /** The asker's workspaces this turn reads that the whole chat does not share (`lib/textGroupHomeOnly.ts`). */
    unshared: v.optional(v.array(v.string())),
    timeZone: v.string(),
    /** The tagger's handle (their personal workspace's slug), so the answer can say who asked; "" when none. */
    handle: v.string(),
    /** False when only a command was asked: no token was minted. */
    minted: v.boolean(),
    /** Each person in the chat's handle, so what they said before the tag is filed by name, never by number; and their account's name, when it has one. */
    names: v.array(v.object({ phone: v.string(), handle: v.string(), name: v.optional(v.string()) })),
    /**
     * A label for each person with no account (or who isn't a member of the workspace the answer names), and the
     * tagger's label when they are one of them. A guest never appears in `names`, so an email is never offered to go
     * from a guest's account. Guest mode itself is retired (`lib/textGroupGuests.ts`).
     */
    guests: v.optional(v.array(v.object({ phone: v.string(), label: v.string() }))),
    guestTagger: v.optional(v.string()),
    /** The sender has no account and may be told they can text Tex on their own (`lib/ownChatLine.ts`). */
    ownChatLine: v.optional(v.literal(true)),
    /** When Tex speaks up here, absent until someone in it chose (`engagementChosen` false); the chat's own instructions and updates. */
    engagement: v.optional(engagementValidator),
    engagementChosen: v.boolean(),
    instructions: v.optional(v.string()),
    updates: v.optional(texUpdatesValidator),
    /** Mailboxes shared with this chat, by whose and which address, for the turn to be told (`lib/textGroupMail.ts`). */
    mail: v.optional(v.array(v.object({ handle: v.string(), address: v.string(), askerSends: v.optional(v.literal(true)), sendsAs: v.optional(v.array(v.string())) }))),
    /** The asker's own connected Gmails not shared here yet, as facts for the turn (`lib/textGroupMail.ts` `askerMailNamed`). */
    askerMail: v.optional(v.array(v.string())),
    /** Calendars shared with this chat, by whose and which address, for the turn to be told (`lib/textGroupCalendar.ts`). */
    calendar: v.optional(v.array(v.object({ handle: v.string(), address: v.string(), reads: v.union(v.literal("events"), v.literal("free_busy")) }))),
    /** The same chat's people by id, handle and team, for Tex's Worker to count its own yeses against (the Tex/Context split). */
    devPeople: v.optional(v.array(v.object({ userId: v.id("users"), name: v.string(), team: v.boolean() }))),
    /** For the route alone, never answered to the Worker: the minted token's connection, for its holder's object. */
    kept: v.optional(keptChatValidator),
  }),
);

export type GroupAnswer =
  | { status: "refused" | "muted" | "stopped" | "started" | "no_shared" }
  | { status: "roster"; outcome: "applied" | "unsure" | "older" | "none"; people: number; numbers: number }
  | { status: "speaks_up"; level: Engagement; by: string }
  | { status: "not_allowed"; slug: string }
  | { status: "invited"; slug: string; count: number; role: string }
  | { status: "mail_shared"; address: string; narrowed: boolean }
  | { status: "mail_unshared"; count: number }
  | { status: "mail_refused" }
  | { status: "unknown_sender"; tell: boolean }
  | ({
      status: "ready";
      slug: string;
      intro: boolean;
      bound: boolean;
      reach?: string[];
      blocked?: { slug: string; who: string; why: "not_member" | "no_account" }[];
      unshared?: string[];
      timeZone: string;
      handle: string;
      minted: boolean;
      names: { phone: string; handle: string; name?: string }[];
      guests?: { phone: string; label: string }[];
      guestTagger?: string;
      ownChatLine?: true;
      devPeople?: { userId: Id<"users">; name: string; team: boolean }[];
      kept?: KeptChat;
    } & ChatSettings);

/** The key a chat is filed under: its line and Sendblue id, hashed, never stored as given. */
export async function groupKeyOf(line: string, groupId: string): Promise<string> {
  return await hashToken(`${line}:${groupId}`);
}

/**
 * One tagged message in a group, or one command. Mints a grant (the hashes
 * given) only when the answer is `ready` and `mint` is set.
 */
export const applyGroupTurn = internalMutationUnlessNarrows({
  args: {
    /** Undo it all if anything here narrows what somebody sees, so it can run again marked (`lib/rowWatch/objectFirst.ts`). */
    unlessNarrows: v.optional(v.boolean()),
    line: v.string(),
    groupKey: v.string(),
    sender: v.string(),
    participants: v.array(v.string()),
    command: v.optional(commandValidator),
    mint: v.boolean(),
    /** A routine's or check-in's own run: not somebody talking, so the chat's last word stays when it was. */
    routine: v.optional(v.boolean()),
    /**
     * A run of `routine` that somebody asked for all the same (their job's report, their ask from another chat): it reads
     * the asker's reach as a text does (`lib/textGroupReach.ts` `askerReach`). Without it a routine reads the chat's.
     */
    asked: v.optional(v.boolean()),
    /** The workspaces the text names (`lib/textGroupHomeOnly.ts`): an asker's own one beyond the room's opens only so. */
    named: v.optional(v.array(v.string())),
    hashedAccessToken: v.string(),
    hashedRefreshToken: v.string(),
    /** What the token is made of when its holder's own object keeps it (`lib/accessHandOff/chatConnection.ts`). Never stored. */
    secret: v.optional(v.string()),
    expiresAt: v.number(),
    /** Staging Tex's simulated group: its row is created marked staging (`lib/stagingPersona.ts`). */
    staging: v.optional(v.literal(true)),
    /** The roster form: only this is applied, muted or not, however many people the chat has, and no turn is answered. */
    roster: v.optional(rosterValidator),
    /** The app's member list this turn read, as the app gave it, and when the read began (`lib/chatRoster.ts`). */
    listed: v.optional(v.array(v.string())),
    readAt: v.optional(v.number()),
    /** Tex's `fd.groupEmailSenders` is on: an email here may be matched to its account (`lib/textGroupAccounts.ts`). */
    emailSenders: v.optional(v.boolean()),
    /** The home made for this chat after a first try asked for one (`lib/chatHomes/withHome.ts`). */
    home: v.optional(madeHomeValidator),
  },
  returns: groupAnswerValidator,
  handler: async (ctx, args): Promise<GroupAnswer> => {
    const key = chatKey(args);
    const answer = await groupTurn(ctx, { ...args, key });
    const kept = answer.status === "ready" && answer.minted ? await keptChat(ctx, key, args.expiresAt) : undefined;
    return kept === undefined || answer.status !== "ready" ? answer : { ...answer, kept };
  },
});

/** The turn itself. `applyGroupTurn` hands back, beside its answer, the connection it minted. */
async function groupTurn(ctx: MutationCtx, args: GroupTurnArgs): Promise<GroupAnswer> {
  if (args.roster !== undefined) return await rosterAnswer(ctx, args.groupKey, args.roster);
  if (!isPhoneNumber(args.line) || !(isPhoneNumber(args.sender) || isEmailHandle(args.sender)) || !/^[0-9a-f]{64}$/.test(args.groupKey)) {
    return { status: "refused" };
  }
  if (args.participants.length === 0 || args.participants.length > MAX_GROUP_PARTICIPANTS) return { status: "refused" };
  // Only the line this message came in on is Tex. Any other entry, another
  // of our lines included, is a participant like anyone else.
  const others = [...new Set(args.participants.filter((phone) => phone !== args.line))];
  if (!others.includes(args.sender)) return { status: "refused" };

  const now = Date.now();
  let group = await groupRow(ctx, args.groupKey, now, args.routine !== true, args.staging === true);
  // Before anything is answered, a muted chat's turn included.
  if (args.listed !== undefined && args.readAt !== undefined && args.listed.length > 0) {
    await applyList(ctx, group, args.listed, args.readAt);
    group = (await ctx.db.get(group._id)) ?? group;
  }
  const senderUser = await linkedUser(ctx, args.sender, args.emailSenders);

  // Anyone in the chat may stop Tex, start it again, or name a level: it cannot leave a group. Who, as `setGroupEngagement` keeps it.
  const command = args.command;
  if (command?.kind === "stop" || command?.kind === "start" || command?.kind === "speaks_up") {
    const by = (senderUser !== null ? await handleOf(ctx, senderUser) : "") || "someone here";
    const setBy = senderUser !== null && by !== "someone here" ? by : await hashToken(`${args.groupKey}:${args.sender}`);
    if (command.kind === "stop") return await muteChat(ctx, group, setBy), { status: "stopped" };
    if (command.kind === "start") return await unmuteChat(ctx, group, setBy), { status: "started" };
    return await setSpeaksUp(ctx, group, command.level, setBy), { status: "speaks_up", level: command.level, by };
  }
  if (speaksUpOf(group) === "off") return { status: "muted" };
  // A bound chat checks in on its own, as a person's Tex does; any word here arms it (`lib/textGroupLooks.ts`).
  await armChatLook(ctx, group, now);

  // "Tex, share my mail from me@work.example here" (`lib/textGroupMail.ts`): only the mailbox's own person.
  if (args.command?.kind === "share_mail") {
    const address = cleanAddress(args.command.address);
    const query = cleanShareQuery(args.command.query);
    const shared = senderUser === null || address === null || query === null ? null : await shareMail(ctx, group, senderUser, address, query, now);
    return shared === null ? { status: "mail_refused" } : { status: "mail_shared", ...shared };
  }
  if (args.command?.kind === "unshare_mail") {
    const address = args.command.address === undefined ? undefined : cleanAddress(args.command.address) ?? "";
    return { status: "mail_unshared", count: senderUser === null ? 0 : await unshareMail(ctx, group, senderUser, address) };
  }

  // "Tex, add everyone here to @slug" (`lib/textGroupInvited.ts`): only an owner there, and then the chat uses it.
  if (args.command?.kind === "invite") {
    const slug = cleanSlug(args.command.slug);
    const role = args.command.role ?? "editor";
    const added = senderUser === null ? null : await inviteEveryone(ctx, senderUser, slug, others, role);
    if (added === null || senderUser === null) return { status: "not_allowed", slug };
    await clearGuests(ctx, group);
    await ctx.db.patch(group._id, { workspaceId: added.workspace._id, boundBy: senderUser });
    return { status: "invited", slug: added.workspace.slug, count: added.count, role };
  }

  // A chat an owner added everyone to ("Tex, add everyone here to @slug", `textGroupInvited.ts`) whose people are all
  // members or invited there works on that whole workspace. Every other chat is answered by its reach, below.
  const counted = group.workspaceId !== undefined ? await ctx.db.get(group.workspaceId) : null;
  const invited = counted === null ? null : await invitedChat(ctx, counted, others, now);
  // A guest chat (retired, E2) answers from its home, as any chat with people who aren't all here shares a workspace.
  if (group.guestGroupId !== undefined) {
    const answer = invited === null || invited.invited.size === 0 ? null : await invitedTurn(ctx, args, group, invited);
    if (invited === null || (answer === null && invited.invited.size > 0)) return (await homeAnswer(ctx, args, group, senderUser, others)) ?? { status: "no_shared" };
    await clearGuests(ctx, group);
    if (answer !== null) return answer;
  }
  if (invited !== null && invited.invited.size > 0) {
    const fresh = (await ctx.db.get(group._id)) ?? group;
    const answer = await invitedTurn(ctx, args, fresh, invited);
    if (answer !== null) return answer;
  }

  // Someone with no account is answered from the chat's home (E1, `lib/textGroupHomeOnly.ts`), whether they tagged
  // Tex or a job they asked for is reporting: the chat's sponsor pays and the grant reads only the home. Every turn of
  // a chat runs on its home and its reach, whatever started it (decided by the owner, 2026-11-12). A command is never
  // a guest's to give.
  if (senderUser === null && args.command === undefined) {
    const answer = await homeAnswer(ctx, args, group, null, others);
    if (answer !== null) return answer;
  }
  if (senderUser === null) {
    // Told once per person per chat, and by a salted hash, never the number.
    const told = new Set(group.toldUnknown ?? []);
    const mark = await hashToken(`${args.groupKey}:${args.sender}`);
    const tell = !told.has(mark);
    if (tell) await ctx.db.patch(group._id, { toldUnknown: [...told, mark].slice(-MAX_GROUP_PARTICIPANTS) });
    return { status: "unknown_sender", tell };
  }

  // Everyone else is answered from the chat's home, on a grant that also reaches the asker's own shared workspaces
  // (`lib/textGroupReach.ts` `askerReach`, Dev2 2026-11-25), or, for a routine, a check-in or the hello, the ones every
  // account holder here shares: none when anyone here has no account. An empty reach means the home alone, never a
  // refusal (the owner, 2026-11-12).
  const answer = await homeAnswer(ctx, args, group, senderUser, others);
  // A deployment with no pinned workspace has no home to answer from: its chat works on the one workspace in its reach.
  if (answer === null) return (await pinnedContextWorkspace(ctx)) === null ? await singleWorkspaceTurn(ctx, args, group, senderUser, others) : { status: "no_shared" };
  return answer;
}

/** The roster form's answer. A chat with no row yet names nobody, and none is made for it. */
async function rosterAnswer(ctx: MutationCtx, groupKey: string, roster: Infer<typeof rosterValidator>): Promise<GroupAnswer> {
  const chat = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).unique();
  if (chat === null) return { status: "roster", outcome: "none", people: 0, numbers: 0 };
  const answer = "gone" in roster ? await applyGone(ctx, chat, roster.gone) : await applyList(ctx, chat, roster.listed, roster.readAt, roster.look === true);
  return { status: "roster", ...answer };
}

type TurnArgs = {
  groupKey: string;
  sender: string;
  routine?: boolean;
  asked?: boolean;
  named?: string[];
  emailSenders?: boolean;
  command?: Infer<typeof commandValidator>;
  mint: boolean;
  key: ChatKey;
  hashedRefreshToken: string;
  expiresAt: number;
  home?: MadeHome;
};
/** Everything `applyGroupTurn` is given, with the token it may mint. */
type GroupTurnArgs = TurnArgs & {
  line: string;
  participants: string[];
  staging?: true;
  roster?: Infer<typeof rosterValidator>;
  listed?: string[];
  readAt?: number;
};

/**
 * A tag in a chat answered from its home (E1, decided by the owner, 2026-10-31; `lib/textGroupHomeOnly.ts`): its people
 * are named on the home, and the grant reads that home alone in the pin. Null when the chat can't be answered this way
 * (no pin on this deployment, or nobody who may pay), and the caller answers as it did before.
 */
async function homeAnswer(
  ctx: MutationCtx,
  args: TurnArgs,
  chat: Doc<"textGroups">,
  senderUser: Id<"users"> | null,
  others: string[],
): Promise<GroupAnswer | null> {
  // Somebody asked for every turn but a routine's, a check-in's or the hello's (rulebook rule 2, Dev2 2026-11-25).
  const asked = args.routine !== true || args.asked === true;
  const turn = await homeOnlyTurn(ctx, { ...args, asked }, chat, senderUser, others);
  if (turn === null) return null;
  // An account holder's ask also reads their own mail and calendars, on their own grant (`lib/textGroupCalendar.ts` `askerCalendars`);
  // which calendars the turn is told is read off that grant, as its reads are (`calendarSharesNamedForToken`).
  const asker = asked && senderUser !== null ? senderUser : null;
  // Read again: the turn may have named this chat's people on its home just now.
  return { status: "ready", ...turn, bound: false, ...engagementOf(chat), ...(await mailSharesNamed(ctx, chat._id, asker)), ...(await askerMailNamed(ctx, chat._id, asker)), ...(await calendarSharesNamedForToken(ctx, chat._id, args.key.hashedAccessToken)), ...(await devShareOf(ctx, (await ctx.db.get(chat._id)) ?? chat)) };
}

/**
 * A deployment with no pinned workspace has no home to put a chat's grant on, so the chat is answered as it was before
 * reach: on the one workspace in its reach (`chatWorkspace`'s rule: the one it was last bound to if still in reach,
 * else the first by name), at team tier, for the tagger. Self-hosting needs this (`CLAUDE.md`: a working context without
 * us), and it widens nothing: the grant reads that one workspace while every person is a member of it
 * (`lib/controlPlane/liveGrants.ts` `groupStillShares`). Nothing is asked of the chat: there is no "use @slug".
 */
async function singleWorkspaceTurn(
  ctx: MutationCtx,
  args: TurnArgs,
  group: Doc<"textGroups">,
  senderUser: Id<"users">,
  others: string[],
): Promise<GroupAnswer> {
  const users: Id<"users">[] = [];
  const phones = new Map<Id<"users">, string>();
  for (const phone of others) {
    const userId = phone === args.sender ? senderUser : await linkedUser(ctx, phone, args.emailSenders);
    if (userId === null) return { status: "no_shared" };
    phones.set(userId, phone);
    if (!users.includes(userId)) users.push(userId);
  }
  const reach = await reachOf(ctx, group, users);
  const workspace = (reach.find((row) => row.workspace._id === group.workspaceId) ?? reach[0])?.workspace;
  if (workspace === undefined) return { status: "no_shared" };
  if (group.workspaceId !== workspace._id) await ctx.db.patch(group._id, { workspaceId: workspace._id, boundBy: senderUser });
  const intro = group.introducedAt === undefined;
  const minted = args.mint && args.command === undefined;
  if (minted) {
    const ok = await mintGroupGrant(ctx, {
      group,
      workspaceId: workspace._id,
      tagger: senderUser,
      coViewerIds: users.filter((userId) => userId !== senderUser),
      found: [...phones].map(([userId, phone]) => ({ userId, phone })),
      key: args.key,
      hashedRefreshToken: args.hashedRefreshToken,
      expiresAt: args.expiresAt,
      participants: others.length,
      // The sender's own account holds this grant, so the turn is their own tag: a login they kept for themselves, and
      // changing who has one by text, count here as on the invited path (`ownTagToken`; missed once, 2026-11-12).
      ownTag: true,
      ownText: args.routine !== true,
    });
    if (!ok) return { status: "no_shared" };
  }
  const introduced = intro && minted;
  if (introduced) await ctx.db.patch(group._id, { introducedAt: Date.now() });
  const names: { phone: string; handle: string; name?: string }[] = [];
  for (const [userId, phone] of phones) names.push(await chatPerson(ctx, phone, userId));
  const timeZone = effectiveTimeZone(undefined, await accountTimeZone(ctx, senderUser));
  const handle = await handleOf(ctx, senderUser);
  return { status: "ready", slug: workspace.slug, intro: introduced, bound: false, reach: [workspace.slug], timeZone, handle, minted, names, ...engagementOf(group), ...(await mailSharesNamed(ctx, group._id, senderUser)), ...(await askerMailNamed(ctx, group._id, senderUser)), ...(await calendarSharesNamedForToken(ctx, group._id, args.key.hashedAccessToken)), ...(await devShareOf(ctx, group)) };
}

/** A slug as a command said it: no "@", lowercase, bounded. */
function cleanSlug(said: string): string {
  return said.trim().replace(/^@/, "").toLowerCase().slice(0, MAX_SLUG);
}

/**
 * One tag in a chat whose people are members of the workspace or invited there by number (`lib/textGroupInvited.ts`). The grant reads at team tier, as any chat's does. It is the tagger's own when they are a
 * member, and otherwise the binder's, an owner or editor in the chat, clamped to the invitation's role and marked so
 * it acts for nobody's own account. Null when it can't answer this way and the chat goes on as before: nobody here
 * who may stand behind an invited person's tag.
 */
async function invitedTurn(
  ctx: MutationCtx,
  args: TurnArgs,
  chat: Doc<"textGroups">,
  invited: InvitedChat,
): Promise<GroupAnswer | null> {
  const workspace = invited.workspace;
  const taggerUser = invited.members.get(args.sender) ?? null;
  let actor = taggerUser;
  const taggerInvitation = invited.invited.get(args.sender);
  if (actor === null) {
    const binder = chat.workspaceId === workspace._id ? chat.boundBy : undefined;
    const inChat = binder !== undefined && [...invited.members.values()].includes(binder);
    if (!inChat || !(await mayOpenToGuests(ctx, workspace._id, binder)) || (await phoneSignInPaused(ctx, binder))) return null;
    actor = binder;
  }
  const minted = args.mint && args.command === undefined;
  if (minted) {
    const ok = await mintGroupGrant(ctx, {
      group: chat,
      workspaceId: workspace._id,
      tagger: actor,
      coViewerIds: [...new Set(invited.members.values())].filter((userId) => userId !== actor),
      found: [...invited.members].map(([phone, userId]) => ({ userId, phone })),
      key: args.key,
      hashedRefreshToken: args.hashedRefreshToken,
      expiresAt: args.expiresAt,
      participants: invited.members.size + invited.invited.size,
      invited: {
        invitationIds: [...invited.invited.values()].map((row) => row._id),
        ...(taggerInvitation !== undefined ? { taggerRole: taggerInvitation.role } : {}),
      },
      ownTag: taggerUser !== null,
      ownText: taggerUser !== null && args.routine !== true,
      home: args.home,
    });
    if (!ok) return null;
  }
  const introduced = chat.introducedAt === undefined && minted;
  if (introduced) await ctx.db.patch(chat._id, { introducedAt: Date.now() });
  const names: { phone: string; handle: string; name?: string }[] = [];
  for (const [phone, userId] of invited.members) names.push(await chatPerson(ctx, phone, userId));
  // An invited person is named by a label, never by number, as a guest is.
  const guests: { phone: string; label: string }[] = [];
  for (const phone of invited.invited.keys()) guests.push({ phone, label: await guestLabel(args.groupKey, phone) });
  const timeZone = effectiveTimeZone(undefined, await accountTimeZone(ctx, actor));
  const handle = taggerUser !== null ? await handleOf(ctx, taggerUser) : "";
  const tagger = taggerUser !== null ? {} : { guestTagger: await guestLabel(args.groupKey, args.sender) };
  return { status: "ready", slug: workspace.slug, intro: introduced, bound: false, reach: [workspace.slug], timeZone, handle, minted, names, guests, ...tagger, ...engagementOf(chat), ...(await mailSharesNamed(ctx, chat._id, taggerUser)), ...(await askerMailNamed(ctx, chat._id, taggerUser)), ...(await calendarSharesNamedForToken(ctx, chat._id, args.key.hashedAccessToken)), ...(await devShareOf(ctx, chat)) };
}

async function groupRow(ctx: MutationCtx, groupKey: string, now: number, touch: boolean, staging = false): Promise<Doc<"textGroups">> {
  const existing = await ctx.db
    .query("textGroups")
    .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
    .unique();
  if (existing !== null && !touch) return existing;
  if (existing !== null) {
    await ctx.db.patch(existing._id, { lastSeenAt: now });
    return { ...existing, lastSeenAt: now };
  }
  const id = await ctx.db.insert("textGroups", { groupKey, lastSeenAt: now, ...(staging ? { staging: true as const } : {}) });
  return (await ctx.db.get(id))!;
}

async function mintGroupGrant(
  ctx: MutationCtx,
  input: {
    group: Doc<"textGroups">;
    workspaceId: Id<"workspaces">;
    tagger: Id<"users">;
    coViewerIds: Id<"users">[];
    /** Everyone in the chat with an account and the number each was found by: whom the home may name (`chatRoster.ts`). */
    found: Found[];
    key: ChatKey;
    hashedRefreshToken: string;
    expiresAt: number;
    participants: number;
    /** Invited family (`lib/textGroupInvited.ts`): the invitations counted, and the invited tagger's role when one tagged. */
    invited?: { invitationIds: Id<"workspaceInvitations">[]; taggerRole?: "editor" | "member" };
    /** The grant's own person tagged Tex: their turn's token may use a login they saved for themselves (`ownTagToken`). */
    ownTag?: boolean;
    /** Their own text started this turn, not a routine or a report run as them (`lib/groupTexter.ts`). */
    ownText: boolean;
    home?: MadeHome;
  },
): Promise<boolean> {
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", input.workspaceId).eq("userId", input.tagger))
    .unique();
  if (membership === null) return false;
  // Never `context:private`: a group reads at team tier whoever tagged Tex.
  // An invited person's tag acts through the binder, and never past the invitation's role.
  const taggerRole = input.invited?.taggerRole;
  const scopes = clampScopes(clampScopes([SCOPE_READ, SCOPE_WRITE], membership.role), taggerRole ?? membership.role);
  if (!hasOperationScope(scopes)) return false;
  // Every turn in the chat is metered to its sponsor, who brought Tex in, whoever tagged it (the owner, 2026-10-31).
  // The sponsor is set once, here, when the row has none (`lib/textGroupUsage.ts`).
  const fresh = (await ctx.db.get(input.group._id)) ?? input.group;
  const sponsor = sponsorOf(fresh, input.tagger);
  const sponsorMeter = (await phoneSignInPaused(ctx, sponsor)) ? null : await personalWorkspaceOf(ctx, sponsor);
  // The sponsor has no personal workspace, or texting is paused for them: keep today's meter, the tagger's.
  const meterWorkspaceId = sponsorMeter ?? (await personalWorkspaceOf(ctx, input.tagger));
  if (meterWorkspaceId === null) return false;
  await ensureGroupClient(ctx, TEXTS_GROUP_CLIENT_ID, TEXTS_GROUP_CLIENT_NAME);
  await heldBy(ctx, input.key, input.tagger);

  const invited =
    input.invited === undefined
      ? {}
      : { coInvitationIds: input.invited.invitationIds, ...(taggerRole !== undefined ? { invitedTaggerRole: taggerRole } : {}) };
  const texGroup = { groupId: input.group._id, coViewerIds: input.coViewerIds, meterWorkspaceId, ...invited, ...(input.ownTag === true && taggerRole === undefined ? { ownTagToken: input.key.hashedAccessToken } : {}) };
  const ownToken = input.ownText ? input.key.hashedAccessToken : null;
  const token = {
    scopes,
    texGroup,
    hashedRefreshToken: input.hashedRefreshToken,
    hashedAccessToken: input.key.hashedAccessToken,
    accessTokenExpiresAt: input.expiresAt,
  };
  // One grant per person per chat, and each turn's mint puts its token on it. The replaced token stays good until its
  // own expiry (`keepEarlierToken`): the same person's job, its report and their next text run at once, and a mint
  // that revoked the last token cut off whichever was still running (a job's report, 2026-11-08).
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", input.workspaceId).eq("userId", input.tagger))
    .collect();
  const reusable = grants.find(
    (grant) => grant.clientId === TEXTS_GROUP_CLIENT_ID && grant.status === "active" && grant.texGroup?.groupId === input.group._id,
  );
  if (reusable === undefined) {
    await ctx.db.insert("oauthGrants", {
      workspaceId: input.workspaceId,
      userId: input.tagger,
      clientId: TEXTS_GROUP_CLIENT_ID,
      ...token,
      texGroup: { ...texGroup, ...textTokensAfter(undefined, ownToken) },
      status: "active",
      createdAt: Date.now(),
    });
  } else {
    await keepEarlierToken(ctx, reusable);
    await ctx.db.patch(reusable._id, { ...token, texGroup: { ...texGroup, ...textTokensAfter(reusable.texGroup, ownToken) } });
  }
  if (fresh.sponsorId === undefined) await ctx.db.patch(input.group._id, { sponsorId: sponsor });
  await ensureChatHome(ctx, (await ctx.db.get(input.group._id)) ?? input.group, await namesOnTurn(ctx, input.group._id, input.found), input.tagger, input.home);
  await recordAudit(ctx, {
    workspaceId: input.workspaceId,
    actorUserId: input.tagger,
    actorClientId: TEXTS_GROUP_CLIENT_ID,
    action: "texts.group.session.opened",
    details: {
      scopes: scopes.join(" "),
      participants: input.participants,
      ...(input.invited !== undefined ? { invited: input.invited.invitationIds.length, invitedTagger: taggerRole !== undefined } : {}),
    },
  });
  return true;
}

/**
 * When Tex speaks up in a group, chosen by someone in it (contract section 4, now `speaksUp`). Only for a chat Tex
 * already has a row for: a choice never creates one. A number given as `setBy` is kept only as a `groupKey`-salted
 * hash, like `toldUnknown`.
 */
export const setGroupEngagement = internalMutation({
  args: { groupKey: v.string(), style: engagementValidator, setBy: v.string() },
  returns: v.union(v.literal("set"), v.literal("unknown")),
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("textGroups")
      .withIndex("by_key", (q) => q.eq("groupKey", args.groupKey))
      .unique();
    if (chat === null) return "unknown";
    const setBy = isPhoneNumber(args.setBy) ? await hashToken(`${args.groupKey}:${args.setBy}`) : args.setBy;
    await setSpeaksUp(ctx, chat, args.style, setBy);
    return "set";
  },
});

/** The workspace a decision is metered against: a group's one workspace in reach (`chatWorkspace`), or null when it has none. */
export const groupDecideWorkspace = internalQuery({
  args: { groupKey: v.string() },
  returns: v.union(v.id("workspaces"), v.null()),
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("textGroups")
      .withIndex("by_key", (q) => q.eq("groupKey", args.groupKey))
      .unique();
    if (chat === null) return null;
    // Decide is metered to the chat's sponsor, as its turns are (`lib/textGroupUsage.ts`; Dev2, 2026-11-01), in every
    // group: a home-only chat reaches no shared workspace, and before this every decide there was refused as no_group.
    const sponsor = chat.sponsorId ?? chat.boundBy;
    if (sponsor !== undefined) return await personalWorkspaceOf(ctx, sponsor);
    // A row from before sponsors (written on its next mint): the chat's shared workspace, as before.
    return (await chatWorkspace(ctx, chat))?._id ?? null;
  },
});
