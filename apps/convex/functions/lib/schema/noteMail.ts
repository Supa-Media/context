import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Note mail mailboxes (`docs/decisions/note-mail.md`).
 *
 * The mail itself is in the note's own file, in the customer's bucket. This
 * row is only what lets the gateway say "2 new for you" on any call: which
 * note an agent joined, under which name, through which grant, and the time
 * of the last message it has read. A path and a short name, never mail text.
 *
 * Bound to the grant that joined: another connection presenting the same
 * mailbox id is answered as if it did not exist.
 */
export const noteMailTables = {
  noteMailboxes: defineTable({
    /** What the agent passes as `mailbox`. Not a credential: it only selects. */
    mailboxId: v.string(),
    grantId: v.id("oauthGrants"),
    workspaceId: v.id("workspaces"),
    /** The note's path when it was joined. */
    path: v.string(),
    /** The name the agent joined as, `[a-z0-9-]`, up to 24. */
    name: v.string(),
    /** The time (ISO) of the newest message this mailbox has read. */
    readThrough: v.optional(v.string()),
    /**
     * On a person's own Tex's mailbox: a digest of each line its person sent it (`apps/mcp/src/mail/lineKey.js`), noted
     * by `askTexMail` from their own token, newest last. A mail run takes its request from these lines only. Never a
     * word of them.
     */
    ownerLines: v.optional(v.array(v.string())),
    /**
     * The Tex background job whose turn joined this mailbox, when it joined from one. The gateway looks mailboxes up
     * by this to deliver new mail to that job at once. An id the job presents, `[A-Za-z0-9_-]{8,64}`, never a credential.
     */
    jobId: v.optional(v.string()),
    /**
     * The person's own machine whose session joined this mailbox (a cloud VM's Claude Code, `device` on join). The
     * gateway pushes new mail down that machine's socket. Removed with the machine (`functions/texMachineDevices.ts`).
     */
    machineId: v.optional(v.id("texMachines")),
    /**
     * The group chat whose Tex sent mail here unjoined (`functions/noteMail.ts` `texSeatMailbox`, grant client
     * `context_texts_group`): a reply from someone else wakes that chat's check-in (`askChatMail`, which marks the
     * chat with the reply's note; decided by the owner, 2026-11-29: mail replies go through the chat's check-in, so
     * people are not pulled into every AI thread). The chat's own row is kept while the chat is, not its grant.
     */
    chatId: v.optional(v.id("textGroups")),
    /**
     * A person's Tex's mailbox for asks to an executive assistant position Tex holds for them (SUPA-254,
     * `functions/noteMail.ts` `seatAsk`): kept apart from the "tex" a line by name reaches, so the two never share a run
     * or a read mark. Its runs get a bounded token (`lib/controlPlane/seatRunGrants.ts`).
     */
    seat: v.optional(v.literal(true)),
    /**
     * When an ordinary connection's join was handed to the note's own workspace object, which answers for it since
     * (`apps/mcp/src/mail/joins.js`, 2027-01-02). The row holds its name for nobody and stays only so an id handed
     * back late is carried again.
     */
    movedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_mailboxId", ["mailboxId"])
    .index("by_workspace_path_name", ["workspaceId", "path", "name"])
    .index("by_machine", ["machineId"])
    // A job's own mailboxes, so a job part on a computer joins every note under its job's one name (`joinMailbox`).
    .index("by_job", ["jobId"])
    // A bot's joins under its mail name across a workspace, handed to its new login when it is set up again (`handOverBotJoins`).
    .index("by_workspace_name", ["workspaceId", "name"]),

  /**
   * Tex in mail (`functions/noteMail.ts` `askTexMail`, `docs/decisions/note-mail.md`): a line sent to Tex on a note
   * whose mail a person's own Tex joined from their texts, waiting for that person's Tex to read it and answer. The
   * gateway asks with the sender's token; the texting Worker claims it for the owner and gets a texting session for the
   * run (`functions/texMail.ts`). Names and ids only, never a word of the mail. Kept an hour after it ran, for the cap.
   */
  texMailRuns: defineTable({
    /** The Tex mailbox the line was sent to. */
    mailboxId: v.string(),
    /** Whose Tex answers, and their personal workspace, which names their Tex store. */
    userId: v.id("users"),
    ownerWorkspaceId: v.id("workspaces"),
    /** The note the mail is on. */
    workspaceId: v.id("workspaces"),
    path: v.string(),
    status: v.union(v.literal("due"), v.literal("claimed")),
    /**
     * A run woken by an ask to a Tex-held executive assistant position (SUPA-254), never by a line to "tex" by name:
     * claimed with a bounded token (`lib/controlPlane/seatRunGrants.ts`), and it answers only these asks, each a line
     * by its time and signer, written by `writer`, a member checked live when the run is woken and again when claimed.
     */
    seat: v.optional(
      v.object({
        /** What a link would name to open the note, by its object when the run was woken (`insideByRows`). */
        ids: v.optional(v.array(v.string())),
        asks: v.array(
          v.object({
            at: v.string(),
            from: v.string(),
            writer: v.id("users"),
            /** Follow-ups so far for this ask (a seat run's retries, at most 2). */
            attempt: v.optional(v.number()),
          }),
        ),
      }),
    ),
    createdAt: v.number(),
  })
    .index("by_owner_status", ["ownerWorkspaceId", "status"])
    .index("by_mailbox", ["mailboxId"])
    .index("by_user", ["userId"]),
};
