/**
 * What the control plane still says about a share link, which is names and accounts. The links are their workspace
 * object's (`workspaceStore/shareLinks.js`).
 */
import { ControlPlaneError } from "./client.js";

/** As long as the workspace object waits: its caller, a person opening a link, is waiting too. */
const HAND_OVER_TIMEOUT_MS = 5_000;
/** Every live link of one workspace: a hundred or so, each a few hundred bytes. */
const HAND_OVER_MAX_BYTES = 2_000_000;
/** As long as a link's preview has (`infra/router/src/previewTitles.ts`), and a little: an unfurler gives up sooner. */
const HOME_TIMEOUT_MS = 3_000;

export function createLinkMethods({ post, required }) {
  return {
    /**
     * Every link the control plane still holds for a workspace, given to its object, which owns them from then on
     * (`workspaceStore/shareCarry.js`): asked by that object alone. They are ended there in the same step.
     */
    async takeShareLinks(workspaceId) {
      const links = required(await post("/gateway/links/list", { workspaceId }, { timeoutMs: HAND_OVER_TIMEOUT_MS, maxBytes: HAND_OVER_MAX_BYTES }), "links");
      if (!Array.isArray(links)) throw new ControlPlaneError("malformed links");
      return links;
    },

    /**
     * Where a share link is, by what the control plane keeps, which is names: `{handle, slug?, routePath?}`, or the
     * `{token}` of a link it once made. `{workspaceId, slug, website}`: `website` is `{title}` where a page of the
     * workspace's own website owns the address, and everything is null where nothing does.
     */
    async shareHome(ask) {
      const home = required(await post("/gateway/links/list", { home: ask }, { timeoutMs: HOME_TIMEOUT_MS }), "home");
      if (home === null || typeof home !== "object") throw new ControlPlaneError("malformed share home");
      const { workspaceId = null, slug = null, website = null } = home;
      if (![workspaceId, slug].every((value) => value === null || (typeof value === "string" && value !== ""))) throw new ControlPlaneError("malformed share home");
      return { workspaceId, slug, website: website === null ? null : { title: typeof website.title === "string" ? website.title : null } };
    },

    /** The addresses this sign-in's person has confirmed as theirs. */
    async readerEmails(accessToken) {
      const emails = required(await post("/gateway/links/list", { reader: accessToken }, { timeoutMs: HOME_TIMEOUT_MS }), "emails");
      if (!Array.isArray(emails)) throw new ControlPlaneError("malformed addresses");
      return emails.filter((email) => typeof email === "string" && email !== "").slice(0, 20);
    },
  };
}
