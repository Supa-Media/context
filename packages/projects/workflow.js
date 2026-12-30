import { lifecycleGraph } from "../shared/src/lifecycleGraph.cjs";

/** Resolve the actionable step without letting an unrelated blocker stop the whole plan. */
export function workflow(rows) {
  const { eligible, problem } = lifecycleGraph(rows);
  const open = rows.filter(r => !["done", "skipped", "cancelled"].includes(r.state));
  const ready = open.filter(r => eligible.has(r.id));
  const step = ready.find(r => r.state === "active")
    ?? ready.find(r => r.state !== "waiting")
    ?? ready[0]
    ?? open.find(r => r.blocked_by || r.state === "blocked")
    ?? open[0];
  return { open, step, problem, eligible: eligible.has(step?.id) };
}

export function diagnoseWorkflow(flow, result, clean) {
  const row = flow.step;
  const actor = clean(row.assignee || "builder");
  if (row.blocked_by || row.state === "blocked")
    return result("blocked", clean(row.blocked_by) || "Blocker unspecified", "Ask the builder to identify the resolver and clear the obstacle.");
  if (!flow.eligible) return result("dependency", "Prerequisites incomplete", "Check the required steps before starting.");
  if (row.state === "failed") return result("failed", clean(row.step) + " failed", "Return the finding to the builder for correction.");
  if (row.state === "active") return result("verify", "Step marked active", "Confirm execution before retrying.");
  if (row.state === "waiting") return result("waiting", "Waiting for " + actor, "Check the existing request before sending another.");
  if (row.type === "review") return result("review", "Independent review due", "Request review from " + actor + ".");
  if (row.type === "decision") return result("decision", "Decision required", "Request a decision from " + actor + ".");
  return result("ready", "Prerequisites met", "Start " + clean(row.step) + ".");
}
