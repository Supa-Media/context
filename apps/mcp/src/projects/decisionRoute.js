import { parsePolicy } from "./approvalPolicy.js";
import { delegatedQuorum, effectivePolicy } from "./decisionDelegation.js";
import { positionGraph } from "./positionGraph.js";
import { decisionPatch } from "./decisionPatch.js";
import { lifecycleSteps } from "../workspaceStore/lifecycleAsks.js";

const scope = ["workspace", "project", "step", "revision", "policyRevision", "chartRevision", "area", "decision"];

// Route verified identities, authorities and revisions. Live callers obtain
// these from gateway authentication and workspace storage.
export function decisionRoute(input) {
  const { positions, links, authorizedHumans, proposer, openedAt, now, votes, area, decision } = input;
  if (
    ![...scope, "proposer"].every((k) => typeof input[k] === "string" && input[k].trim()) ||
    !Number.isFinite(openedAt) ||
    !Number.isFinite(now) ||
    now < openedAt ||
    !Array.isArray(authorizedHumans)
  )
    throw new Error("Incomplete decision scope");
  const policy = parsePolicy(input.policyMarkdown);
  const graph = positionGraph(positions, links);
  const seats = new Map(positions.map((p) => [p.id, p]));
  if (
    policy.area !== area ||
    policy.decision !== decision ||
    !graph.ownerOf(area) ||
    policy.eligiblePositions.some((id) => !seats.has(id))
  )
    throw new Error("Unresolved decision policy");
  const authorized = (p) => p.kind === "human" && authorizedHumans.includes(p.id);
  const current = votes.filter(
    (v) => scope.every((k) => v[k] === input[k]) && ["approve", "decline"].includes(v.outcome),
  );
  const rulings = new Set(
    current
      .filter((v) => {
        const seat = seats.get(v.position);
        return seat && seat.actor && seat.actor === v.actor && authorized(seat);
      })
      .map((v) => v.outcome),
  );
  if (rulings.size > 1) return { status: "blocked", reason: "conflicting_rulings" };
  if (rulings.size) return { status: rulings.has("approve") ? "approved" : "declined", reason: "human_ruling" };
  const result = delegatedQuorum({
    policy: effectivePolicy(policy, positions, links, now, graph),
    positions,
    proposer,
    votes: current,
    openedAt,
    now,
  });
  if (result.status !== "escalate") return result;
  const nextHuman = graph.humanFor(area, authorized)?.id;
  return nextHuman
    ? { ...result, nextHuman }
    : { ...result, status: "blocked", reason: "missing_authorized_human", trigger: result.reason };
}

// A policy gate must be explicitly named on the row. No rewriting waiting_on.
export function rehearseDecision(input) {
  const route = decisionRoute(input);
  const { csv, step, revision, currentEtag, evidence, decision } = input;
  if (route.status !== "approved") return { route, csv };
  const row = lifecycleSteps(csv).find((r) => r.id === step);
  if (!row?.assignee && !row?.approvers.includes(decision)) throw new Error("Missing explicit policy gate");
  const updated = decisionPatch({
    csv,
    step,
    expectedEtag: revision,
    currentEtag,
    principal: decision,
    waitingOn: row.waitingOn,
    nextWaitingOn: row.waitingOn,
    evidence,
  });
  return { route, csv: updated };
}
