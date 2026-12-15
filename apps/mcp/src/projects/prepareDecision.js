import { parsePolicy } from "./approvalPolicy.js";
import { effectivePolicy } from "./decisionDelegation.js";
import { objectReader } from "../store/objectLookup.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { decisionRoute } from "./decisionRoute.js";
import { signDecisionVote } from "./decisionSigner.js";

// Only vote comes from the requester. The gateway must supply the current
// proposal, chart and prior ballots from trusted storage for this revision.
// This prepares a result only. Recheck all versions at commit time.
export async function prepareDecision({ session, store, proposal, prior, vote, now }) {
  const ballot = await signDecisionVote({ session, store, scope: proposal, positions: proposal.positions, vote });
  const reader = objectReader(store.objectReading);
  if (!reader || reader.judged.userId !== session.actorUserId || reader.judged.setupRead)
    throw new Error("Invalid policy reader");
  const { area, decision, policyRevision } = ballot;
  const { policyMarkdown } = await loadDecisionPolicy({
    client: reader.client,
    reader: reader.judged,
    area,
    decision,
    policyRevision,
  });
  const seat = proposal.positions.find((position) => position.id === ballot.position);
  if (
    seat.kind === "bot" &&
    !effectivePolicy(parsePolicy(policyMarkdown), proposal.positions, proposal.links, now).eligiblePositions.includes(
      seat.id,
    )
  ) {
    throw new Error("Decision vote is not eligible");
  }
  const votes = [...prior, ballot];
  const actors = new Map();
  for (const item of votes) {
    if (!item.grantId || (actors.has(item.grantId) && actors.get(item.grantId) !== item.actor))
      throw new Error("Invalid vote grant");
    actors.set(item.grantId, item.actor);
  }
  const route = decisionRoute({ ...proposal, policyMarkdown, votes, now });
  return { ballot, route };
}
