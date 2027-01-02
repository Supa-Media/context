/**
 * Note mail mailboxes (`docs/decisions/note-mail.md`): join, look up, mark
 * read, and list the mailboxes a Tex background job joined on a note. The
 * access token is the proof, as for the session; nothing about the mail's
 * text crosses.
 */

export function createMailMethods({ post }) {
  return {
    /**
     * `{ mailbox }`, `{ error: "name_taken" | "refused" }` or `{ error: "own_name", name }` (a job part's own name). `jobId` is sent only when it is a string: the Tex
     * background job whose turn is joining, so the gateway can deliver mail to that job at once.
     */
    async joinMailbox(accessToken, workspaceId, path, name, jobId, machineId, readThrough) {
      return await post("/gateway/mail/join", {
        accessToken,
        workspaceId,
        path,
        name,
        ...(typeof jobId === "string" ? { jobId } : {}),
        // A session on one of the person's machines joining as that machine (`device`), so mail reaches it at once.
        ...(typeof machineId === "string" ? { machineId } : {}),
        // How far this connection had read in the note's object, when it joined there as itself first (`mail/joins.js`).
        ...(typeof readThrough === "string" ? { readThrough } : {}),
      });
    },

    /**
     * What the control plane holds of an ordinary connection's join (`mail/joins.js`). `step` "look" answers
     * `{ free: true }` nobody's or `{ mailbox }` its own; "moved", once the note's object has kept it, marks it so.
     */
    async carryMailbox(accessToken, workspaceId, path, name, step) {
      return await post("/gateway/mail/join", { accessToken, workspaceId, path, name, carry: step });
    },

    /**
     * Leave a note's mail: this token's grant's own joins on the note removed, all of them or only `name`'s
     * (`functions/noteMail.ts` `leaveMailbox`). `{ left: [names] }` (empty when nothing was joined) or `{ error }`.
     */
    async leaveMailbox(accessToken, workspaceId, path, name) {
      return await post("/gateway/mail/leave", { accessToken, workspaceId, path, ...(typeof name === "string" ? { name } : {}) });
    },

    /**
     * A bot bound at its new card takes over the joins its earlier card left under its mail name in this workspace:
     * those held by `fromGrants` (its other logins, as the workspace's object has them bound) or by dead connections
     * (`functions/noteMail.ts` `handOverBotJoins`). `{ moved }` or `{ error: "refused" }`.
     */
    async handOverBotJoins(accessToken, workspaceId, name, fromGrants = []) {
      return await post("/gateway/mail/hand-over", { accessToken, workspaceId, name, fromGrants: Array.isArray(fromGrants) ? fromGrants : [] });
    },

    /** The mailbox this token's grant joined, or null. */
    async getMailbox(accessToken, mailboxId) {
      const answer = await post("/gateway/mail/get", { accessToken, mailboxId });
      return answer?.mailbox ?? null;
    },

    async markMailRead(accessToken, mailboxId, readThrough) {
      return await post("/gateway/mail/read", { accessToken, mailboxId, readThrough });
    },

    /**
     * `[{ mailboxId, name, jobId | machineId, own }]` on this note that a live grant joined from a Tex job or as one of
     * the person's machines; `[]` otherwise.
     */
    async jobMailboxes(accessToken, workspaceId, path) {
      const answer = await post("/gateway/mail/jobs", { accessToken, workspaceId, path });
      return answer?.mailboxes ?? [];
    },

    /**
     * Wake a person's own Tex for a line sent to its mailbox on this note (`functions/noteMail.ts` `askTexMail`): their
     * personal workspace's id, whose Tex store the gateway wakes, or null for every refusal.
     */
    async askTexMail(accessToken, workspaceId, path, mailboxId, line) {
      const answer = await post("/gateway/mail/tex", { accessToken, workspaceId, path, mailboxId, line });
      return typeof answer?.owner === "string" ? answer.owner : null;
    },

    /**
     * Wake the Tex that holds an executive assistant position for asks sent to that seat (SUPA-254,
     * `workspaceStore/asks/texSeatWake.js`): `{owner, mailboxId}`, the person's personal workspace and their Tex's seat
     * mailbox on the note, or null for every refusal. `asks` are `[{ at, from, writer }]`: each line's time and signer,
     * and the account of the member whose line it is, checked live there. Behind the gateway's secret; ids only.
     */
    /** True only when the control plane confirms the note is open only inside the workspace. */
    async seatNoteWorkspaceOnly(workspaceId, path) {
      const answer = await post("/gateway/mail/tex", { workspaceId, path, seatShareCheck: true });
      return answer?.workspaceOnly === true;
    },

    async askTexSeatMail(workspaceId, path, owner, since, asks) {
      const answer = await post("/gateway/mail/tex", { workspaceId, path, seatOwner: owner, since, asks });
      return typeof answer?.owner === "string" && typeof answer?.mailboxId === "string" ? { owner: answer.owner, mailboxId: answer.mailboxId } : null;
    },

    /**
     * Wake a group chat's check-in for a line sent to its chat mailbox on this note (`functions/noteMail.ts`): true when
     * the control plane brought the check-in forward with the note named. Nothing is posted to the chat from here.
     */
    async askChatMail(accessToken, workspaceId, path, mailboxId) {
      const answer = await post("/gateway/mail/chat", { accessToken, workspaceId, path, mailboxId });
      return answer?.woken === true;
    },

    /**
     * A group chat's Tex sent mail on this note unjoined: the chat keeps a mailbox there, so a reply wakes its check-in
     * (`functions/noteMail.ts` `texSeatMailbox`). The mailbox id, or null.
     */
    async texSeatMailbox(accessToken, workspaceId, path) {
      const answer = await post("/gateway/mail/tex-seat", { accessToken, workspaceId, path });
      return typeof answer?.mailboxId === "string" ? answer.mailboxId : null;
    },
  };
}
