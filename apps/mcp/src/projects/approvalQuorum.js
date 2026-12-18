/** Evaluate only the bot quorum. Inputs are expected to be scope/revision checked. */
export function evaluateQuorum({ policy, positions, proposer, votes, openedAt, now }) {
  const positionById = new Map(positions.map((position) => [position.id, position]));
  const eligible = [
    ...new Set(
      positions
        .filter(
          (position) => position.kind === "bot" && position.actor && policy.eligiblePositions.includes(position.id),
        )
        .map((position) => position.actor)
        .filter((actor) => policy.allowProposerVote || actor !== proposer),
    ),
  ];
  const required = Number(policy.botApprovals);
  const cast = new Map();
  for (const vote of votes) {
    const position = positionById.get(vote.position);
    if (
      !position ||
      !policy.eligiblePositions.includes(vote.position) ||
      position.kind !== "bot" ||
      position.actor !== vote.actor ||
      !eligible.includes(vote.actor)
    )
      continue;
    const previous = cast.get(vote.actor);
    if (previous && previous !== vote.outcome) return result("escalate", "conflicting_votes", eligible, []);
    cast.set(vote.actor, vote.outcome);
  }
  const approved = [...cast].filter(([, outcome]) => outcome === "approve").map(([actor]) => actor);
  if ([...cast.values()].includes("decline")) return result("escalate", "declined", eligible, approved);
  if (!Number.isInteger(required) || required < 1 || eligible.length < required)
    return result("escalate", "impossible_quorum", eligible, approved);
  if (approved.length >= required) return result("approved", "quorum_met", eligible, approved);
  if (now - openedAt >= policy.escalateAfterMs) return result("escalate", "timeout", eligible, approved);
  return result("pending", "awaiting_quorum", eligible, approved);
}

function result(status, reason, eligible, approved) {
  return { status, reason, eligible, approved };
}
