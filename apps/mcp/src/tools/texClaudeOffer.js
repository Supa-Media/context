import { TEXTS_CLIENT_ID } from "../machines/reach.js";
import { flagOn } from "../flags.js";
import { ownWorkspaceSession, sessionLedgerPlace } from "./ownWorkspaceSession.js";
import { mayOfferClaude } from "./claudeOfferPolicy.js";

// This is a service-only read. The team list and rollout come from the
// gateway environment; neither is accepted from Tex's action arguments.
// Broader rollout remains disabled until its separate release gate is built.
export async function texClaudeOffer(store, session, env = {}) {
  const team = typeof env.CLAUDE_OFFER_TEAM_WORKSPACES === "string"
    && typeof session?.workspaceId === "string"
    && env.CLAUDE_OFFER_TEAM_WORKSPACES.split(",").map((id) => id.trim()).filter(Boolean).includes(session.workspaceId);
  const place = sessionLedgerPlace(session);
  const ownChat = session?.actorClientId === TEXTS_CLIENT_ID && ownWorkspaceSession(session) && place?.owner?.person === session.workspaceId;
  let mayOffer = false;
  if (env.CLAUDE_OFFER_ROLLOUT === "team" && team && ownChat && flagOn(session, "tex.claude-offer")) {
    try {
      const offers = store?.access?.claudeOffer;
      if (typeof offers?.get === "function" && typeof offers?.connection === "function" && typeof offers?.readiness === "function") {
        const [record, aiConnection, ready] = await Promise.all([offers.get(), offers.connection(), offers.readiness()]);
        const offered = record === null ? false : record && typeof record === "object" && Number.isFinite(record.offeredAt) ? true : undefined;
        mayOffer = ready === true && mayOfferClaude({ rollout: "team", team, ownChat, aiConnection, offered });
      }
    } catch {
      // A missing or failed authoritative read must never become permission.
    }
  }
  const answer = { may_offer: mayOffer };
  return { content: [{ type: "text", text: JSON.stringify(answer) }], structuredContent: answer };
}
