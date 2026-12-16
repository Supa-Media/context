import { rehearseDecision } from "./decisionRoute.js";
import { replayStep } from "./dependencyReplay.js";
import { routingSnapshot } from "./routingSnapshot.js";

/**
 * Rehearse an immutable lifecycle snapshot. A revision identifies the entire
 * input snapshot, including ownership and required decisions. Receipts are
 * hypothetical evidence, never a source of permission for a live action.
 */
export function rehearse({ csv, workspace, project, revision, receipts = [], dispatched = [] }) {
  return routingSnapshot(csv).map(({ step, owner, waitingOn, approvers }) => {
    const dependencies = approvers.map((actor) => ({ id: "approval:" + actor, actor }));
    if (waitingOn) dependencies.push({ id: "waiting:" + waitingOn, actor: waitingOn });
    const plan = replayStep({ workspace, project, revision, step, owner, dependencies, receipts, dispatched });
    return { step, ...plan };
  });
}

// Keep the original dependency list. Reading only the patched sheet loses the
// transition from one outstanding gate to zero and suppresses the final wake.
export function rehearseScenario(scenario) {
  const { request, csv, workspace, project, revision, now } = scenario;
  if (!request) return { steps: rehearse(scenario) };
  const decision = rehearseDecision({ ...request, csv, workspace, project, revision, now });
  const { step, decision: actor } = request;
  const id = "approval:" + actor;
  const receipts = (scenario.receipts ?? []).filter((r) => r?.step !== step || r?.id !== id);
  if (decision.route.status === "approved") receipts.push({ workspace, project, revision, step, id, actor });
  return { decision, steps: rehearse({ ...scenario, receipts }) };
}
