/**
 * A website's status, or a publish, for an agent on an owner's or editor's
 * connection — `write_note`'s `site` argument (`../tools/notes/site.js`).
 */
import { CONTROL_PLANE_SITE_TIMEOUT_MS, ControlPlaneError } from "./client.js";

/** A saved page drawn for the browser, its pictures inside it: its own up to 7 MB and its design's 4 MB, as text (`lib/fileOps/publishedImages.ts`). */
export const DRAFT_PAGE_BYTE_CAP = 20_000_000;

export function createSiteMethods({ post, required }) {
  return {
    /**
     * The pictures the page at `ask` (`{handle, routePath, legacySlug?}`) publishes to anyone now, and the workspace it is
     * in: `{workspaceId, leaves}`, or `null` for no such page. No credential comes with it (`../http/sitePicture.js`).
     */
    async publishedPictures(ask) {
      const pictures = required(await post("/site/page", { ...ask, pictures: "held" }, { timeoutMs: CONTROL_PLANE_SITE_TIMEOUT_MS }), "pictures");
      if (pictures === null) return null;
      const { workspaceId, leaves } = pictures;
      if (typeof workspaceId !== "string" || workspaceId === "" || !Array.isArray(leaves)) throw new ControlPlaneError("malformed pictures");
      return { workspaceId, leaves };
    },

    /**
     * `{ action: "status" | "check" | "publish" | "screenshot" | "history" | "domain" | "on", draft?, inspect?, page?, revision?, hostname?, form?, unpublished? }` in; the control plane's
     * answer out, or `null` for every refusal — not an owner or editor, no
     * write scope, no such workspace — so nothing here can tell them apart.
     */
    async site(accessToken, expectedWorkspaceId, request) {
      const parsed = await post("/gateway/site", {
        accessToken,
        expectedWorkspaceId,
        action: request.action,
        ...(typeof request.draft === "string" ? { draft: request.draft } : {}),
        ...(typeof request.inspect === "string" ? { path: request.inspect } : {}),
        ...(typeof request.page === "string" ? { path: request.page } : {}),
        ...(typeof request.form === "string" ? { path: request.form } : {}),
        ...(typeof request.revision === "number" ? { revision: request.revision } : {}),
        ...(typeof request.hostname === "string" ? { hostname: request.hostname } : {}),
        ...(request.unpublished === true ? { unpublished: true } : {}),
      }, { timeoutMs: CONTROL_PLANE_SITE_TIMEOUT_MS, ...(request.unpublished === true ? { maxBytes: DRAFT_PAGE_BYTE_CAP } : {}) });
      const site = required(parsed, "site");
      if (site === null) return null;
      if (!site || typeof site !== "object") throw new ControlPlaneError("malformed site");
      return site;
    },
  };
}
