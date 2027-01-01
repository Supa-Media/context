import { defineTable } from "convex/server";
import { v } from "convex/values";
import { texStyleValidator } from "../texStyle";
import { speaksUpValidator, texUpdatesValidator } from "../texInstructions";

/**
 * The iMessage group chats Tex has been tagged in (`functions/textGroups.ts`).
 *
 * Metadata only, never a message: which workspaces the chat reaches, when
 * Tex speaks up and how it talks there, and whether its intro went. A chat is named by a hash of its line
 * and Sendblue's `group_id`, so this table never holds the id itself, and the
 * participants are never stored here: they arrive with every message and are
 * resolved again each time (decided by the owner, 2026-10-20;
 * `docs/decisions/texting-assistant.md`). A guest chat's numbers are kept
 * beside it as keyed hashes only (`chatGuestPhones`, `lib/guestPhones.ts`).
 */
export const textGroupTables = {
  textGroups: defineTable({
    /** sha256 of `<line>:<group_id>`. */
    groupKey: v.string(),
    /**
     * The Tex simulator's group, opened by staging Tex (`lib/stagingPersona.ts` `stagingBodyIsSimulatedGroup`): a
     * test-only row, its people the staging test account and fictional numbers alone, removed by
     * `textGroupsStaging.purge` (Billy's condition 2, 2026-12-06).
     */
    staging: v.optional(v.literal(true)),
    /**
     * DEPRECATED (2026-10-31): the one workspace a chat used to be bound to ("Tex, use @slug"). Nothing binds a chat
     * now: its reach is every shared workspace all its people share (`reach`). Kept readable for old rows and set by
     * "Tex, add everyone here to @slug"; where one workspace is needed, `chatWorkspace` (`lib/textGroupReach.ts`)
     * takes this one if it is still in reach, else the first in reach by name.
     */
    workspaceId: v.optional(v.id("workspaces")),
    /**
     * The chat's reach as of its last turn (`lib/textGroupReach.ts`) and the accounts it was worked out for. A hint to
     * re-check live, never trusted as it stands: every consumer re-reads each person's membership. `reachGuests` are
     * the numbers in it with no account, each of which must still hold a phone invitation to a workspace in reach.
     */
    reach: v.optional(v.array(v.id("workspaces"))),
    reachPeople: v.optional(v.array(v.id("users"))),
    reachGuests: v.optional(v.array(v.string())),
    boundBy: v.optional(v.id("users")),
    /**
     * The person who brought Tex into the chat (decided by the owner, 2026-10-31): set once, by the first account
     * holder whose turn mints a grant here, and never overwritten. Every turn in the chat is metered to the sponsor's
     * personal workspace, whoever tagged Tex. Absent on rows from before: read as `boundBy`, then the tagger
     * (`lib/textGroupUsage.ts`), and written on the next turn that mints.
     */
    sponsorId: v.optional(v.id("users")),
    /** "Tex, stop" before 2026-11-01, now `speaksUp: "off"`. Unread once migrated (`texChatRules.ts` `speaksUpOf`). TODO: drop. */
    mutedAt: v.optional(v.number()),
    mutedBy: v.optional(v.id("users")),
    /** When the one intro line went, so it goes once. */
    introducedAt: v.optional(v.number()),
    /** Hashes of senders who are not set up and were told so once (`groupKey`-salted, never a number). */
    toldUnknown: v.optional(v.array(v.string())),
    /**
     * Legacy guest mode (`lib/textGroupGuests.ts`, decided by the owner 2026-10-25, retired 2026-10-31): the chat's own group in
     * `workspaceId`, named with three words, and its folder, shared with that group to edit. Nothing sets these now;
     * old rows keep them until `clearGuests` clears them, and `guestBinder` reads them.
     */
    guestGroupId: v.optional(v.id("workspaceGroups")),
    guestFolder: v.optional(v.string()),
    /** The token the folder is shared behind until it has a row of its own (`lib/nodes/chatFolders.ts`). */
    guestToken: v.optional(v.string()),
    /** The folder's row has been given the group's grant once; from then on the row is the owner's to change. */
    guestFolderGranted: v.optional(v.boolean()),
    /**
     * The accounts in the chat who aren't members of the workspace, named on the chat's folder row to edit so they
     * reach it in the app, and taken off it when they leave the chat (`lib/textGroupGuestSync.ts`). Account ids only,
     * never a phone number.
     */
    guestFolderUsers: v.optional(v.array(v.id("users"))),
    /**
     * The same folder and accounts once `clearGuests` has cleared the fields above, kept only when it could not be told
     * which folder is the chat's, or the folder refused: a later member list still has them to take off.
     */
    guestLeft: v.optional(
      v.object({ workspaceId: v.id("workspaces"), path: v.string(), groupId: v.optional(v.id("workspaceGroups")), users: v.array(v.id("users")) }),
    ),
    /**
     * When Tex speaks up (Dev2, 2026-11-01, mute folded in as `off`; `docs/decisions/texting-assistant.md`).
     * Absent: never chosen, so the Worker asks before its first answer and uses `followAlong` meanwhile. `off`: nothing
     * but "Tex, start" or a level named is answered; `speaksUpBefore` is the level it replaced, put back by "Tex, start".
     * Who set it: a display handle or label as the Worker named them, or a `groupKey`-salted hash of a number.
     */
    speaksUp: v.optional(speaksUpValidator),
    speaksUpBefore: v.optional(speaksUpValidator),
    speaksUpSetBy: v.optional(v.string()),
    speaksUpSetAt: v.optional(v.number()),
    /** The chat's own instructions (`lib/texInstructions.ts`), the text before their last change, and who changed them when, as `speaksUpSetBy`. */
    instructions: v.optional(v.string()),
    instructionsBefore: v.optional(v.string()),
    instructionsSetBy: v.optional(v.string()),
    instructionsSetAt: v.optional(v.number()),
    /** Progress updates (`lib/texInstructions.ts`): absent is normal. */
    updates: v.optional(texUpdatesValidator),
    /** Unread since 2026-11-01: when Tex spoke up, now `speaksUp`, and the old style dials, now `instructions`. TODO: drop after the migration. */
    engagement: v.optional(v.union(v.literal("quiet"), v.literal("attentive"), v.literal("followAlong"), v.literal("helpful"))),
    engagementSetBy: v.optional(v.string()),
    engagementSetAt: v.optional(v.number()),
    texStyle: v.optional(texStyleValidator),
    texStyleSetBy: v.optional(v.string()),
    texStyleSetAt: v.optional(v.number()),
    /**
     * The chat's home (`lib/textGroupHome.ts`, decided by the owner, 2026-10-31): `tex/groups/<words>/` in the pinned
     * workspace, sealed to the chat's people, and the accounts its row names now, each to edit. Account ids only.
     */
    homeWords: v.optional(v.string()),
    homeUsers: v.optional(v.array(v.id("users"))),
    /** The token the workspace object grants the home by, and the stamp of the last change of its people, which only rises. */
    homeNote: v.optional(v.string()),
    homeAt: v.optional(v.number()),
    /**
     * The newest member list the messaging app gave for the chat (`lib/chatRoster.ts`): when its read began, who is on it,
     * who the app said went since and when, and the address a turn last found each account by. Keyed hashes
     * (`lib/guestPhones.ts`), never a number or an email.
     */
    roster: v.optional(
      v.object({
        at: v.optional(v.number()),
        present: v.optional(v.array(v.string())),
        gone: v.array(v.object({ mark: v.string(), at: v.number() })),
        seen: v.array(v.object({ userId: v.id("users"), mark: v.string() })),
      }),
    ),
    /**
     * The chat's iMessage name as its last message gave it (decided by the owner, 2026-11-02; `textGroupNames.ts`):
     * shown in the app as its home's name, never handed to a model, since anyone in the chat can set it. Absent for
     * a chat with no name, which is shown by its people.
     */
    chatName: v.optional(v.string()),
    /**
     * Which app the chat is in, as its last message came (decided by the owner, 2026-11-02: "a drawn green whatsapp
     * logo or a drawn blue imessage logo"), so its home is drawn with that app's mark. Absent until its next message.
     */
    chatService: v.optional(v.union(v.literal("imessage"), v.literal("whatsapp"))),
    lastSeenAt: v.number(),
    /**
     * The chat's own check-in (`lib/textGroupLooks.ts`, decided by the owner, 2026-10-27): when the next look is
     * due (a daily slot, or sooner for new mail shared here), when the last was handed out, and the lease of the one
     * out now. Times only, never what it saw.
     */
    nextLookAt: v.optional(v.number()),
    lastLookAt: v.optional(v.number()),
    lookRunId: v.optional(v.string()),
    lookClaimedAt: v.optional(v.number()),
    /** When mail last reached the chat's own address (`lib/groupMailIngest.ts`): a look after it reads its mail folder. */
    mailAt: v.optional(v.number()),
    /**
     * Replies on notes this chat's Tex mailed from, since its last look (`functions/noteMail.ts` `askChatMail`,
     * `lib/textGroupLooks.ts` `wakeChatReplyLook`; decided by the owner, 2026-11-29). The check-in reads their mail and
     * decides whether the chat hears. Paths and times only, never mail text; at most five, the newest.
     */
    mailReplies: v.optional(
      v.array(
        v.object({
          workspaceId: v.id("workspaces"),
          path: v.string(),
          at: v.number(),
        }),
      ),
    ),
    /**
     * Answers held from this chat because someone here couldn't open what they carried (`functions/groupHolds.ts`;
     * Dev2, 2026-11-26), and the asker's yes that shared one. Ids, workspace slugs, the asker and times, and the people
     * here when it was held as keyed hashes of their numbers (`lib/guestPhones.ts`), never a number or a word of the
     * answer. A shared hold lets its workspaces be said here while everyone present is one of those people; a newcomer
     * locks them again.
     */
    holds: v.optional(
      v.array(
        v.object({
          id: v.string(),
          slugs: v.array(v.string()),
          people: v.array(v.string()),
          by: v.id("users"),
          at: v.number(),
          sharedAt: v.optional(v.number()),
        }),
      ),
    ),
  })
    .index("by_key", ["groupKey"])
    .index("by_staging", ["staging"])
    .index("by_workspace", ["workspaceId"])
    .index("by_nextLookAt", ["nextLookAt"])
    .index("by_home_words", ["homeWords"])
    .index("by_look_run", ["lookRunId"]),
  /**
   * What each person spent in a group chat, per UTC day (`lib/textGroupUsage.ts`, decided by the owner, 2026-10-31):
   * the cost of each finished turn, recorded against the person who tagged Tex. `who` is `user:<userId>` for an
   * account holder, `phone:<E.164>` for a number, or `guest` for a guest tagger whose number is not known to the
   * gateway yet. Counts and cost only, never a message.
   */
  textGroupUsage: defineTable({
    groupId: v.id("textGroups"),
    who: v.string(),
    /** YYYY-MM-DD, UTC. */
    day: v.string(),
    turns: v.number(),
    /** Micro-USD, priced as `addUsage` prices the same turn. */
    costMicroUsd: v.number(),
    updatedAt: v.number(),
  }).index("by_group_day_who", ["groupId", "day", "who"]),
  /**
   * A mailbox its owner shares with one chat (`lib/textGroupMail.ts`, decided by
   * the owner, 2026-10-27; `docs/decisions/texting-assistant.md`):
   * the chat's turns may search and open that Gmail, narrowed by `query`, while
   * the sharer is still one of the chat's people. The share is the chat's, not a
   * workspace's (2026-11-11); `workspaceId` is where it is audited: the sharer's
   * personal workspace (rows written before then name the workspace the chat
   * was bound to, and nothing reads it as a rule). The address is the sharer's
   * own; no message is ever kept here.
   */
  chatMailShares: defineTable({
    groupKey: v.string(),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    /** Lower-cased: one of the sharer's own connected Gmail addresses. */
    address: v.string(),
    /** A Gmail search every read is narrowed by, or none for the whole mailbox. */
    query: v.optional(v.string()),
    createdAt: v.number(),
    /**
     * Retired the day they were added (2026-10-27): the chat's look moved to its own row (`textGroups.nextLookAt`).
     * Left so rows written that day still match; nothing reads or writes them.
     */
    nextLookAt: v.optional(v.number()),
    lastLookAt: v.optional(v.number()),
    lookRunId: v.optional(v.string()),
    lookClaimedAt: v.optional(v.number()),
  })
    .index("by_group", ["groupKey"])
    .index("by_user", ["userId"]),
  /**
   * A Google calendar shared with one group chat (`lib/textGroupCalendar.ts`): the mirror of `chatMailShares`, without
   * a search. Lower-cased address, one of the sharer's own connected calendars; the sharer's personal workspace holds
   * the connection. Nothing of a day is kept here.
   */
  chatCalendarShares: defineTable({
    groupKey: v.string(),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    address: v.string(),
    createdAt: v.number(),
    /**
     * When its person stopped it: the row is kept, read by nothing, so a later "stop sharing" can say it was already
     * stopped and when, rather than that it was never shared (Dev2, 2026-11-27).
     */
    endedAt: v.optional(v.number()),
  })
    .index("by_group", ["groupKey"])
    .index("by_user", ["userId"]),
};
