import graph from "../../../../packages/shared/src/lifecycleGraph.cjs";
import { seatStepPrompt, SEAT_STEP, reviewEvidence } from "./seatSteps.js";

export const { lifecycleGraph } = graph;

// An explicit assignment names the executor. A blocked step instead asks its builder to resolve it.
export function graphStep(read, builder, position) {
  const assignee = read("assignee") || "builder";
  const type = read("type").toLowerCase();
  const state = read("state").toLowerCase() || "pending";
  const role = /^position:([a-z0-9][a-z0-9-]{0,62})$/i.exec(assignee)?.[1];
  const subagent = /^subagent:(.+)$/i.exec(assignee)?.[1];
  const executor = role ? position(role) : subagent || assignee === "builder" ? builder : assignee;
  const blocked_by = read("blocked_by") || (!executor ? "No holder for " + assignee : "");
  const stopped = blocked_by || state === "blocked";
  const review = subagent && type === "review";
  const prompt = stopped ? "Resolve blocker: " + (blocked_by || "ask the assignee why") :
    state === "waiting" ? "Project step: Check the existing request. Do not start another." :
    review ? seatStepPrompt(SEAT_STEP) :
    "Project step: " + (subagent ? "Delegate to " + assignee + ". " : "") + read("instructions");
  return {
    type, assignee, builder, blocked_by, instructions: read("instructions"), depends_on: read("depends_on"),
    owner: stopped || state === "failed" ? builder : executor,
    state: stopped && !["done", "skipped", "parked", "cancelled"].includes(state) ? "blocked" : state,
    link: reviewEvidence(read("evidence")), doneWhen: read("done_when"), prompt,
  };
}

export function graphAsks(steps) {
  const { eligible, problem } = lifecycleGraph(steps.map(s => s.state === "blocked" ? { ...s, state: "pending", blocked_by: "" } : s));
  if (problem) return [];
  return steps.filter(step => eligible.has(step.id) && step.owner);
}
