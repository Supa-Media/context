/**
 * An approval's step, through the app that keeps it (`apps/bindings/decisions.js`). Every step is a project's today.
 * Without that app a call about a project is refused by name, and everything that needs no step (the chart, the inbox,
 * a position's reviews) goes on working.
 */
import { decisionBindings } from "../apps/bindings/decisions.js";
import { NO_PROJECTS_APP } from "./noProjects.js";

export function decisionSteps(bindings) {
  const call = (name) => async (input) => {
    if (!bindings.projects) throw new Error(NO_PROJECTS_APP);
    return bindings.projects[name](input);
  };
  return { decisionWriteback: call("decisionWriteback"), readDecisionStep: call("readDecisionStep"), requireDecisionAccess: call("requireDecisionAccess") };
}

export const { decisionWriteback, readDecisionStep, requireDecisionAccess } = decisionSteps(decisionBindings);
