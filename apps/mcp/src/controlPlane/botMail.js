/**
 * A bot that holds an area, told that mail arrived for it, or that one of its area's routines is due
 * (`POST /gateway/bots/mail`). The workspace object that
 * saved the note sends this (`workspaceStore/botMail.js`); the control plane calls the bot's webhook if one is
 * saved, sealed there. Names and paths, and a message's words only where the workspace object cleared them for the
 * bot's own clearance (`workspaceStore/hookClearance.js`, GB-276); never an address or a key.
 */

/** `{text}` when there are words to pass on, else nothing. */
const wordsOf = (text) => (typeof text === "string" && text.trim() !== "" ? { text } : {});

const BOT_MAIL_TIMEOUT_MS = 30_000;

export function createBotMailMethods({ post }) {
  return {
    /**
     * Resolves `{ok, status}`; throws when the control plane is unreachable. `type` is `"routine"` for an area's
     * routine that came due (`workspaceStore/areaRoutines.js`), whose `note` is the routine note; `"comment"` for a comment
     * that tagged the bot, with its `thread`; mail otherwise.
     */
    async botMail(workspaceId, { bot, area, note, from, type, thread, topic, comment, form, csv, rows, kinds, batched, urgent, typed, text, notes, senders, for_person }) {
      // A wake (`workspaceStore/botWake.js`): asks wait for the bot unread. It names the most urgent one the bot reads,
      // where there is one (GB-276); the control plane clears it as a wake on the bot alone.
      if (type === "wake") {
        // A new ask on the person the bot assists says whose it is (SUPA-254, `asks/personWake.js`): a handle only.
        const whose = typeof for_person === "string" && for_person.startsWith("@") ? { for_person } : {};
        const ask = typeof note === "string" && note !== ""
          ? {
              ...(typeof from === "string" && from !== "" ? { from } : {}),
              note,
              ...(typeof thread === "string" && thread !== "" ? { thread } : {}),
              ...(typeof topic === "string" && topic !== "" ? { topic } : {}),
              ...wordsOf(text),
              ...(urgent === true ? { urgent: true } : {}),
              ...(Array.isArray(notes) ? { notes } : {}),
              ...(Array.isArray(senders) ? { senders } : {}),
            }
          : {};
        return await post("/gateway/bots/mail", { workspaceId, bot, type, ...whose, ...ask }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      }
      // A comment that tagged the bot (`workspaceStore/commentTags.js`) names its comment thread, and the comment's key,
      // which the webhook call carries as its idempotency key so a retry is recognised as the same comment.
      if (type === "comment") return await post("/gateway/bots/mail", { workspaceId, bot, area, note, from, type, thread, ...(typeof comment === "string" && comment !== "" ? { comment } : {}), ...wordsOf(text) }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      // A form whose playbook names the bot as its handler (`workspaceStore/formRows.js`): the form, its sheet and the
      // row ids that arrived, never a value.
      if (type === "form") return await post("/gateway/bots/mail", { workspaceId, bot, area: "", note, from: "form", type, form, csv, rows, kinds, batched: batched === true }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      // A mail line's thread and topic ride along (`projects/mail-threading`): a topic is a few words its sender chose.
      const threaded = type !== "routine" && typeof thread === "string" ? { thread, ...(typeof topic === "string" ? { topic } : {}) } : {};
      // A person's line is urgent, and one they typed in the Context app says a person wrote it (`mailUrgency.js`).
      const marked = type === "routine" ? {} : { ...(urgent === true ? { urgent: true } : {}), ...(typed === true ? { typed: true } : {}) };
      return await post("/gateway/bots/mail", { workspaceId, bot, area, note, from, ...(type === "routine" ? { type } : {}), ...threaded, ...marked, ...(type === "routine" ? {} : wordsOf(text)) }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
    },

    /** An agent's `manage area` webhook step, cleared with the person's own token: list, set or test. Never a secret back. */
    async botHook(accessToken, expectedWorkspaceId, request) {
      const parsed = await post("/gateway/bots/hook", { accessToken, expectedWorkspaceId, ...request }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      return parsed && typeof parsed === "object" ? parsed : { error: "the control plane gave no answer" };
    },

    /**
     * A bot's helpers (`tools/notes/botHelpers.js`; `apps/convex/functions/botHelpers.ts`): `start` with the bot's own
     * token for a one-time ticket, `claim` with only the ticket (from `http/botHelperClaim.js`) for the helper's token,
     * `end` with the helper's token or its bot's. Each answers `{error}` in words a person can act on.
     */
    async botHelper(action, body) {
      const parsed = await post(`/gateway/bots/helper/${action}`, body, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      return parsed && typeof parsed === "object" ? parsed : { error: "the control plane gave no answer" };
    },

    /** A bot spending its one-time webhook command (`http/botHookUpload.js`): the ticket and the header's value, no person's token. */
    async botHookTicket(ticket, value) {
      const parsed = await post("/gateway/bots/hook-ticket", { ticket, value }, { timeoutMs: BOT_MAIL_TIMEOUT_MS });
      return parsed && typeof parsed === "object" ? parsed : { error: "the control plane gave no answer" };
    },
  };
}
