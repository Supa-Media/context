/**
 * A rehearsal of a project's approvals on paper, for `scripts/rehearse-routing.mjs`: what each open step still waits for,
 * and what one decision would change in its lifecycle. Nothing is read, written or sent.
 *
 * Who may decide and what counts as answered are Context's, handed in: `decisionRoute` and `replayStep` (the gateway's `approvals/`).
 */
import { lifecycleSteps } from "./object/lifecycleAsks.js";
import { decisionPatch } from "./rules/decisionPatch.js";
import { routingSnapshot } from "./rules/routingSnapshot.js";

export function rehearsal({ decisionRoute, replayStep }) {
  /**
   * Rehearse an immutable lifecycle snapshot. A revision identifies the entire
   * input snapshot, including ownership and required decisions. Receipts are
   * hypothetical evidence, never a source of permission for a live action.
   */
  function rehearse({ csv, workspace, project, revision, receipts = [], dispatched = [] }) {
    return routingSnapshot(csv).map(({ step, owner, waitingOn, approvers }) => {
      const dependencies = approvers.map((actor) => ({ id: "approval:" + actor, actor }));
      if (waitingOn) dependencies.push({ id: "waiting:" + waitingOn, actor: waitingOn });
      const plan = replayStep({ workspace, project, revision, step, owner, dependencies, receipts, dispatched });
      return { step, ...plan };
    });
  }

  // Keep the original dependency list. Reading only the patched sheet loses the
  // transition from one outstanding gate to zero and suppresses the final wake.
  function rehearseScenario(scenario) {
    const { request, csv, workspace, project, revision, now } = scenario;
    if (!request) return { steps: rehearse(scenario) };
    const decision = rehearseDecision({ ...request, csv, workspace, project, revision, now });
    const { step, decision: actor } = request;
    const id = "approval:" + actor;
    const receipts = (scenario.receipts ?? []).filter((r) => r?.step !== step || r?.id !== id);
    if (decision.route.status === "approved") receipts.push({ workspace, project, revision, step, id, actor });
    return { decision, steps: rehearse({ ...scenario, receipts }) };
  }

  // A policy gate must be explicitly named on the row. No rewriting waiting_on.
  function rehearseDecision(input) {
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

  return Object.freeze({ rehearse, rehearseScenario, rehearseDecision });
}
