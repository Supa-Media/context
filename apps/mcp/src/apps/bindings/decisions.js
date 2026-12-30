// Where an approval's step is kept. Approvals (`approvals/`) decide who may approve and record the answer; the app that
// owns the step reads it and writes the approval into it. Projects keeps its steps in `lifecycle.csv`.
import { decisionWriteback, readDecisionStep, requireDecisionAccess } from "../../projects/decisionWriteback.js";
export const decisionBindings = { projects: { decisionWriteback, readDecisionStep, requireDecisionAccess } };
