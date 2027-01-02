/**
 * What the control plane still keeps about a workspace's notes: the chaos score's history, the forwarding ledger it
 * writes, and a page's cover. The tree itself is the workspace object's (`../store/objectManifest.js`).
 *
 * Spends the same two proofs `/gateway/site` does: the gateway secret, and the
 * person's own access token. The control plane chooses the workspace from the
 * token's grant and the clearance from the person's role in it, so nothing
 * this gateway concludes about either can widen what comes back.
 */

/** A manifest page is a few thousand names; a slow one costs the tool its answer, and it says so. */
export const TREE_MANIFEST_TIMEOUT_MS = 6_000;

/**
 * Bytes one tree answer may be. A manifest page is up to 10,000 names;
 * the 256 KB every other control-plane answer is held to refused any
 * workspace past about three thousand notes, which then listed the bucket.
 */
export const TREE_RESPONSE_BYTE_CAP = 16_000_000;

export function createTreeMethods({ post }) {
  return {
    /**
     * The tree's facts for this grant (`/gateway/tree/facts`): a move's link
     * candidates (`{ ask: "links", sources, names }`) or the chaos score's
     * extras and history (`{ ask: "chaos", today? }`), notes' props
     * (`{ ask: "props", paths }`), one note's links and backlinks
     * (`{ ask: "neighbors", path }`, `../tools/related.js`), or, for a writer, which names are taken
     * (`{ ask: "names", paths }`,
     * `../tree/names.js`). `{ served: false }`
     * where the tree does not serve it, and for every refusal. Convex itself answers only the chaos score and the
     * forwarding ledger (`apps/convex/functions/lib/nodes/gatewayFacts.ts`); the rest is the workspace
     * object's answer, and is never asked here (`../http/routing.js` `CONTROL_PLANE_FACTS`).
     *
     * @param {string} accessToken
     * @param {string} expectedWorkspaceId
     * @param {{ask: "links", sources: string[], names: string[]} | {ask: "chaos", today?: {all: number, team: number}} | {ask: "props", paths: string[]} | {ask: "names", paths: string[]}} request
     */
    async readTreeFacts(accessToken, expectedWorkspaceId, request) {
      const parsed = await post(
        "/gateway/tree/facts",
        {
          ask: request?.ask,
          ...(Array.isArray(request?.sources) ? { sources: request.sources } : {}),
          ...(Array.isArray(request?.names) ? { names: request.names } : {}),
          ...(Array.isArray(request?.paths) ? { paths: request.paths } : {}),
          ...(typeof request?.path === "string" ? { path: request.path } : {}),
          ...(request?.today ? { today: request.today } : {}),
          // Last, so nothing in the request can stand in for the person's token.
          accessToken,
          expectedWorkspaceId,
        },
        { timeoutMs: TREE_MANIFEST_TIMEOUT_MS, maxBytes: TREE_RESPONSE_BYTE_CAP }
      );
      if (!parsed || parsed.served !== true) return { served: false };
      return parsed;
    },

    /**
     * A move's forwarding addresses (`{ from, to, kind }`) or the icons it
     * carries (`{ from, to }`), recorded in the control plane's rows
     * (`/gateway/tree/touch`, `apps/convex/functions/smallData.ts`), which
     * write `.context/forwarding.json` and `.context/folder-icons.json`
     * behind them. Awaited, unlike the rest of a touch, so the next read
     * follows the move. Paths only; at most `SMALL_DATA_BATCH` a request.
     *
     * @param {string} workspaceId
     * @param {{forwarding?: {from: string, to: string, kind: "note"|"folder"}[], icons?: {from: string, to: string}[]}} moved
     */
    async recordMoved(workspaceId, moved) {
      if (typeof workspaceId !== "string" || !workspaceId) return null;
      for (const field of ["forwarding", "icons"]) {
        const list = Array.isArray(moved?.[field]) ? moved[field] : [];
        for (let at = 0; at < list.length; at += SMALL_DATA_BATCH) {
          await post("/gateway/tree/touch", { workspaceId, [field]: list.slice(at, at + SMALL_DATA_BATCH) });
        }
      }
      return true;
    },

    /**
     * The cover just drawn of a `.page.md` note (`draw_visual` template
     * `page`), kept in the person's bucket so a linked page's card shows it
     * (`/gateway/page-cover`). True once kept; false for every refusal.
     *
     * @param {string} accessToken
     * @param {string} expectedWorkspaceId
     * @param {string} path
     * @param {string} png base64
     */
    async recordPageCover(accessToken, expectedWorkspaceId, path, png) {
      if (typeof png !== "string" || png.length > MAX_COVER_CHARS) return false;
      const parsed = await post("/gateway/page-cover", { path, png, accessToken, expectedWorkspaceId }, { timeoutMs: PAGE_COVER_TIMEOUT_MS });
      return parsed?.recorded === true;
    },
  };
}

/** A cover's base64, at most: the control plane takes up to 2 MB of picture (`MAX_COVER_BYTES`). */
export const MAX_COVER_CHARS = 2_666_668;
/** Writing a cover is a bucket write; it never holds up the turn for long. */
export const PAGE_COVER_TIMEOUT_MS = 8_000;

/** Forwarding addresses or icon moves one request carries: the control plane's `TOUCH_SMALL_DATA`. */
export const SMALL_DATA_BATCH = 100;
