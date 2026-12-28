/**
 * Held asks, as both sides name them: the gateway keeps them (`apps/mcp/src/tools/approvals.js`) and settles them
 * (`apps/mcp/src/tools/texAsks.js`); Tex reads and answers them only through the `tex_asks` action
 * (in Tex's repository).
 */

/** The Context-side action Tex settles, arms and disarms its held asks with. Never advertised, never a model's. */
const TEX_ASKS_TOOL = "tex_asks";
/** A texted ask listens for a yes at most this long (`approvals.js` `TEXTING_TTL_MS`). */
const TEXTING_TTL_MS = 12 * 60 * 60 * 1000;
/** A texted listing that reaches every chat (`approvals.js` `listPending`): what only the sweeping disarms ask for. */
const EVERY_CHAT = Symbol.for("context.asks.every_chat");
/** A card's payment ask (`apps/mcp/src/vault/pay.js`). */
const VAULT_PAY = "vault_pay";

/**
 * `tex_asks` `pay_state` with a group's `chat`: how its payment questions stand for the person whose turn it is.
 *   `own`: their last one: "open", "accepted", "unclear" (a yes is being taken), "closed", or null for none lately.
 *   `moved`: Tex asked the chat something after it. `shown`: the text it went out as.
 *   `other`: one asked by somebody else is open. Never whose, nor its card, shop or total.
 * A settle of one may also answer `not_asker` (`reason` "unnamed" or "other") or `two_open`: nothing paid, still open.
 */
const PAY_STATE = "pay_state";

module.exports = { TEX_ASKS_TOOL, TEXTING_TTL_MS, EVERY_CHAT, VAULT_PAY, PAY_STATE };
