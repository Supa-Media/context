import { evaluateQuorum } from "./approvalQuorum.js";
import { positionGraph } from "../organization/positionGraph.js";

const named = (value) => typeof value === "string" && value.trim() !== "";

/** Add direct, explicitly granted acting seats for the eligible owner of this decision's area. */
export function effectivePolicy(policy, positions, links, now, graph = positionGraph(positions, links)) {
  const owner = graph.ownerOf(policy.area);
  if (owner?.kind !== "bot" || !owner.actor || !policy.eligiblePositions.includes(owner.id)) return policy;

  const acting = links
    .filter((link) => {
      const seat = positions.find(({ id }) => id === link.from);
      return (
        link.to === owner.id &&
        seat?.kind === "bot" &&
        named(link.source) &&
        named(link.grantor) &&
        (link.notBefore == null || (Number.isFinite(link.notBefore) && now >= link.notBefore)) &&
        (link.revoked == null || link.revoked === false) &&
        (link.revokedAt == null || (Number.isFinite(link.revokedAt) && now < link.revokedAt)) &&
        graph.actsFor(link.from, owner.id, policy.area, policy.decision, now)
      );
    })
    .map(({ from }) => from);
  if (acting.length === 0) return policy;

  return {
    ...policy,
    eligiblePositions: [...new Set([...policy.eligiblePositions, ...acting])],
    acting,
    representedActor: owner.actor,
    directPositions: policy.eligiblePositions.filter((id) => !acting.includes(id)),
  };
}

/** Acting ballots retain their actual actor, with one quorum contribution for the represented seat. */
export function delegatedQuorum(input) {
  const { policy, positions, proposer, votes } = input;
  const raw = evaluateQuorum(input);
  if (!policy.acting || raw.reason === "conflicting_votes") return raw;

  const ownSeat = (vote) => policy.directPositions.includes(vote.position);
  const seats = new Map(positions.map((seat) => [seat.id, seat]));
  const shared = (vote) => vote.actor === policy.representedActor || !ownSeat(vote);
  const valid = votes.filter(
    (v) =>
      seats.get(v.position)?.kind === "bot" &&
      seats.get(v.position)?.actor === v.actor &&
      policy.eligiblePositions.includes(v.position) &&
      raw.eligible.includes(v.actor),
  );
  // Prefer a decline in the shared slot so an actual reviewer can still escalate.
  const sharedBallot = valid.find((v) => shared(v) && v.outcome === "decline") ?? valid.find(shared);
  const counted = valid.filter((v) => !shared(v) || v === sharedBallot);
  const result = evaluateQuorum({ ...input, votes: counted });
  if (result.reason === "declined") return result;

  const directActors = new Set(
    positions
      .filter(
        (seat) => seat.kind === "bot" && policy.directPositions.includes(seat.id) && raw.eligible.includes(seat.actor),
      )
      .map(({ actor }) => actor),
  );
  // An acting seat adds headroom only when the represented actor cannot vote
  // and a substitute who does not already have a direct vote is available.
  const substituted =
    !directActors.has(policy.representedActor) && raw.eligible.some((actor) => !directActors.has(actor));
  if (directActors.size + Number(substituted) < policy.botApprovals) {
    return { ...result, status: "escalate", reason: "impossible_quorum" };
  }
  return result;
}
