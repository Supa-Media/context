/** An approval's step in a project's lifecycle (`packages/projects/decisions.js`), over the session's own notes. */
import { notesOfSession } from "../apps/ownCalls.js";
import * as decisions from "../../../../packages/projects/decisions.js";
import { projectRootsOf } from "./projectIds.js";

const bound = ({ store, session, markdownReads = false, ...input }) => ({
  ...input, stored: markdownReads, notes: notesOfSession(store, session), roots: () => projectRootsOf(store),
});

export const requireDecisionAccess = async (input) => decisions.requireDecisionAccess(bound(input));
export const readDecisionStep = async (input) => decisions.readDecisionStep(bound(input));
export const decisionWriteback = async (input) => decisions.writeDecision(bound(input));
