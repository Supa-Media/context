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
