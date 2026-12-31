// A workspace that uses Projects, for the tests of what it does there: Projects starts off (`ui.startsOff`), so one that
// uses it has chosen it on, and its object was told so.
import { ENABLEMENT_KEY, noDecisions, renderEnablement, withDecision } from "../../src/plugins/enablement.js";
import { appsOff } from "../../src/workspaceStore/appsOff.js";

export { ENABLEMENT_KEY };

/** The settings file with Projects chosen on, over `decisions`. */
export const projectsOnFile = (decisions = noDecisions()) => renderEnablement(withDecision(decisions, "context-app-projects", true));

/** The object told that Projects is on, and was all along: nothing already due is passed over. */
export const projectsOnHere = (sql) => appsOff(sql, { offAtFirst: () => false }).told([], ["projects"]);
