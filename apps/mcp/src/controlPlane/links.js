/**
 * Share links: mint, list and revoke — the single exception to `team never
 * means public` (non-negotiable #5).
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

    /**
     * Mint a link and get back its URL.
     *
     * **The URL rather than the token**, which is the whole point of the
     * route: an agent that assembled an address would be guessing at `/s/`
     * versus `/share/`, at whether the readable slug is there, and at the
     * origin of a self-hosted deployment. The control plane builds it from the
     * same function the console's Copy link uses.
     *
     * `null` for a caller the control plane did not clear as the owner — one
     * answer, so nothing here reconstructs a reason it deliberately did not
     * give. `{ refused }` for a cleared owner whose mint was refused (a note
     * the team cannot read, an encrypted note, the share cap): the owner is
     * owed the reason, and it used to arrive as a 500.
     */
    async createLink(accessToken, expectedWorkspaceId, request) {
      const parsed = await post("/gateway/links/create", {
        accessToken,
        expectedWorkspaceId,
        ...request,
      });
      const link = required(parsed, "link");
      if (link === null) {
        // Present only when the caller was cleared as the owner and the mint
        // itself refused — the console's sentence for the same refusal.
        return typeof parsed.refused === "string" && parsed.refused !== ""
          ? { refused: parsed.refused }
          : null;
      }
      if (!link || typeof link !== "object") throw new ControlPlaneError("malformed link");
      const shortRefused = parsed.shortRefused ?? null;
      return { link, shortRefused: typeof shortRefused === "string" ? shortRefused : null };
    },

    /** Every live link in this context, or `null` for a caller who may not ask. */
    async listLinks(accessToken, expectedWorkspaceId) {
      const parsed = await post("/gateway/links/list", {
        accessToken,
        expectedWorkspaceId,
      });
      const links = required(parsed, "links");
      if (links === null) return null;
      if (!Array.isArray(links)) throw new ControlPlaneError("malformed links");
      return links;
    },

    /**
     * Take one back. `false` covers "not yours", "already revoked" and "no
     * such id" — the same three the console's own revoke refuses as one.
     */
    async revokeLink(accessToken, expectedWorkspaceId, shareId) {
      const parsed = await post("/gateway/links/revoke", {
        accessToken,
        expectedWorkspaceId,
        shareId,
      });
      return required(parsed, "revoked") === true;
    },
  };
}
