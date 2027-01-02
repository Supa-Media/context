/**
 * Gateway job tickets: create, open and report the result of a job the
 * control plane runs on the gateway's behalf.
 */
import { ControlPlaneError, controlPlaneBase, sha256Hex } from "./client.js";
import { isSignedTicket, openSignedTicket } from "../texStore/signedTicket.js";
import { rememberTicketShared, rememberedTicketShared } from "../texStore/ticketCache.js";

export function createJobMethods({ post, required, env, fetchImpl }) {
  return {
    async createGatewayJob(accessToken, expectedWorkspaceId, job) {
      const parsed = await post("/gateway/jobs/create", {
        accessToken,
        expectedWorkspaceId,
        job,
      });
      if (parsed?.alreadyActive === true) return null;
      const ticket = required(parsed, "ticket");
      if (typeof ticket !== "string" || ticket.length === 0) {
        throw new ControlPlaneError("malformed job ticket");
      }
      return ticket;
    },

    /** `contentSha256`: an image upload's ticket opens only for the bytes it was minted for. */
    async openGatewayJob(ticket, { contentSha256 } = {}) {
      const parsed = await post("/gateway/jobs/open", { ticket, ...(contentSha256 ? { contentSha256 } : {}) });
      const job = required(parsed, "job");
      if (job === null) return null;
      if (!job || typeof job !== "object") throw new ControlPlaneError("malformed job");
      return job;
    },

    async reportGatewayJob(ticket, result) {
      await post("/gateway/jobs/report", { ticket, result });
    },

    /**
     * Spend a mover ticket (`moves/mover.js`): one page of one workspace's
     * whole-bucket move, with both buckets' credentials. `null` when the
     * ticket is spent, expired, or no longer matches the move.
     */
    async openMoverPage(ticket) {
      const parsed = await post("/gateway/mover/open", { ticket });
      const page = required(parsed, "page");
      if (page === null) return null;
      if (!page || typeof page !== "object") throw new ControlPlaneError("malformed mover page");
      return page;
    },

    /**
     * Open a Tex store ticket (`texStore/door.js`): which workspace's control
     * plane call it is, and the owners whose objects it may reach. `null`
     * when it is unknown or expired. A signed one (`texStore/signedTicket.js`)
     * is read here; only the older kind is asked about.
     */
    async openTexStoreTicket(ticket) {
      const now = Date.now();
      if (isSignedTicket(ticket)) return await openSignedTicket(ticket, { base: controlPlaneBase(env), now, fetchImpl });
      // The hash is the cache key. The ticket itself is not kept.
      const hash = await sha256Hex(ticket);
      const cached = await rememberedTicketShared(hash, now);
      if (cached !== null) return cached;
      const parsed = await post("/gateway/tex-store/open", { ticket });
      const opened = required(parsed, "opened");
      if (opened === null) return null;
      if (!opened || typeof opened !== "object" || typeof opened.workspaceId !== "string" || !Array.isArray(opened.owners)) {
        throw new ControlPlaneError("malformed Tex store ticket");
      }
      await rememberTicketShared(hash, opened, now);
      return { workspaceId: opened.workspaceId, owners: opened.owners };
    },
  };
}
