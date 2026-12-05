/**
 * The MCP's `tex_dev` tool's control-plane call (the control plane's `functions/texLabDrafts.ts`, route in
 * `functions/lib/gatewayRoutes/texDev.ts`). The connection's own grant is forwarded verbatim; the control plane takes
 * the person from it and decides who may develop on Tex. Only answers with a known status pass through.
 */

const STATUSES = new Set(["ok", "refused", "not_found", "bad_request", "conflict"]);

/**
 * How big a `tex_dev` answer may be. `set_drafts` carries every Training and Dev draft whole (each up to the control
 * plane's MAX_CONVO, 200 KB), so the gateway's default 256 KB cap refused the listing once a few long conversations
 * were drafted, and every set_* read and edit failed as "could not be reached".
 */
export const TEX_DEV_RESPONSE_BYTE_CAP = 8_000_000;

export function createTexDevMethods({ post }) {
  return {
    /** One `tex_dev` action that reads or changes a Lab draft, or reads the person's Tex page; null when unreachable. */
    async texDev(accessToken, action, args = {}) {
      const parsed = await post("/gateway/tex/dev", { accessToken, action, args }, { maxBytes: TEX_DEV_RESPONSE_BYTE_CAP });
      return parsed && typeof parsed === "object" && STATUSES.has(parsed.status) ? parsed : null;
    },

    /**
     * Whether the Lab page shows the developer `accessToken` belongs to the chat history `owner` names (`{ person }` or
     * `{ chat }`), for the read-only Lab ledger door (`tools/texLabLedger.js`). Only `{ status: "ok" }` is a yes; a
     * refusal or a failure is no. `said`: the yeses Tex's Worker keeps, passed on for the control plane to count; `shares`:
     * its live dev shares, which replace them when sent.
     */
    /** Whether `accessToken` is a Tex developer's (`/gateway/tex/lab-developer`), for the search bench door. A failure is no. */
    async texLabDeveloper(accessToken) {
      try {
        return (await post("/gateway/tex/lab-developer", { accessToken }))?.status === "ok";
      } catch {
        return false;
      }
    },

    /**
     * Every Tex chat's ledger owner, for a developer (`/gateway/tex/lab-all-chats`), for the counts-only door
     * (`tools/texLabCounts.js`): `{ owners, cut }`, or null for a refusal or a failure. The owners never leave the gateway.
     */
    async texLabAllChats(accessToken) {
      try {
        const parsed = await post("/gateway/tex/lab-all-chats", { accessToken });
        return parsed?.status === "ok" && Array.isArray(parsed.owners) ? { owners: parsed.owners, cut: parsed.cut === true } : null;
      } catch {
        return null;
      }
    },

    async texLabReach(accessToken, owner, said, shares) {
      try {
        const parsed = await post("/gateway/tex/lab-reach", { accessToken, owner, ...(Array.isArray(said) ? { said } : {}), ...(Array.isArray(shares) ? { shares } : {}) });
        return parsed?.status === "ok";
      } catch {
        return false;
      }
    },
  };
}
