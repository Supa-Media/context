/** Read-only routing view of the lifecycle steps open in a project sheet. */
import { parseCsvRecords } from "../../../../packages/shared/src/sheetCsv.cjs";
import { currentSteps, isFailedVerification, lifecycleSteps } from "../workspaceStore/lifecycleAsks.js";

/**
 * Return the currently open lifecycle steps and the people still awaited.
 * Verification neighbours and parked-step behaviour follow lifecycleAsks.
 */
export function routingSnapshot(csv) {
  const { records } = parseCsvRecords(String(csv ?? ""));
  const head = (records[0]?.cells ?? []).map((cell) =>
    String(cell)
      .trim()
      .toLowerCase()
      .replace(/:[a-z]+$/, ""),
  );
  const idColumn = head.indexOf("id");
  if (idColumn < 0) throw new Error("Lifecycle sheet is missing the step id column");
  if (new Set(head).size !== head.length) throw new Error("Duplicate lifecycle column");
  const stepColumn = head.indexOf("step");
  const seen = new Set();
  for (const { cells } of records.slice(1)) {
    const id = String(cells[idColumn] ?? "").trim();
    if (!id) throw new Error("Lifecycle sheet has a row with a missing step id");
    if (seen.has(id)) throw new Error(`Lifecycle sheet has duplicate step id: ${id}`);
    if (!String(cells[stepColumn] ?? "").trim()) throw new Error("Missing step name");
    seen.add(id);
  }
  const steps = lifecycleSteps(csv);
  if (steps.length !== seen.size) throw new Error("Lifecycle exceeds the supported step limit");
  return currentSteps(steps).map((step) => {
    const repair = isFailedVerification(step);
    return {
      step: step.id,
      owner: repair ? step.builder || step.owner : step.owner,
      waitingOn: step.waitingOn,
      approvers: repair ? [] : step.approvers.filter((name) => !step.approved.includes(name)),
    };
  });
}
