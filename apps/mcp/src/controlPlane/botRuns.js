/**
 * A bot's run on Cloudflare (SUPA-208): one short-lived grant per run, bound to that bot of that person in one
 * workspace (`POST /gateway/bots/run-grant`), ended when the run reports (`POST /gateway/bots/run-end`). The control
 * plane keeps only the token's hash (`apps/convex/functions/lib/botRunGrants.ts`).
 */

const BOT_RUN_TIMEOUT_MS = 15_000;

/** The transport already refuses an answer that is not an object (`client.js`); an empty one reads as null. */
function objectOrNull(parsed) {
  return parsed && typeof parsed === "object" ? parsed : null;
}

export function createBotRunMethods({ post }) {
  return {
    /**
     * `{ grant: { accessToken, grantId, expiresAt } | null }`, or null for an empty answer. `owner` is
     * the bot's person as a handle (`@seyi` or `seyi`), `bot` its mail name, `botName` its display name. A null grant
     * is every reason the person may not be acted for there; a malformed body throws (status 400). `onTex` asks for a run
     * on Tex's system: `{ grant: null, off: true }`, with nothing minted, while that is off for the bot's person. `helper` marks it a helper's (`botRunner/runClient.js`).
     * `long` asks for two hours instead of one, for a run on a computer kept for its person's bots; one that is not given
     * it gets the hour.
     */
    async botRunGrant(workspaceId, { owner, bot, botName, onTex, helper, long }) {
      return objectOrNull(await post("/gateway/bots/run-grant", { workspaceId, owner, bot, botName, ...(onTex === true ? { onTex } : {}), ...(helper === true ? { helper } : {}), ...(long === true ? { long } : {}) }, { timeoutMs: BOT_RUN_TIMEOUT_MS }));
    },

    /**
     * `{ status: "ended" | "none" | "unknown" }`, or null for an empty answer. `grants` are the hashes of the run's own
     * tokens, so another run of the same bot goes on; without them every live grant of the bot's ends.
     */
    async botRunEnd(workspaceId, { owner, bot, grants }) {
      return objectOrNull(await post("/gateway/bots/run-end", { workspaceId, owner, bot, ...(grants === undefined ? {} : { hashedAccessTokens: grants }) }, { timeoutMs: BOT_RUN_TIMEOUT_MS }));
    },
  };
}
