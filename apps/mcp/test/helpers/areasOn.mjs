// A workspace that uses Areas, for the tests of what it does there: Areas starts off (`ui.startsOff`), so one that uses it
// has chosen it on, and its object was told so.
import { ENABLEMENT_KEY, noDecisions, renderEnablement, withDecision } from "../../src/plugins/enablement.js";
import { appsOff } from "../../src/workspaceStore/appsOff.js";

const areasOn = (decisions = noDecisions()) => withDecision(decisions, "context-app-areas", true);
/** The settings file with Areas chosen on. */
export const areasOnFile = () => renderEnablement(areasOn());
/** The same with Projects too. */
export const areasAndProjectsOnFile = () => renderEnablement(withDecision(areasOn(), "context-app-projects", true));

/** Chosen on in a store of notes. */
export const chooseAreas = (store) => store.put(ENABLEMENT_KEY, areasOnFile());

/** The object told that these are on, and were all along: nothing already due is passed over. */
export const appsOnHere = (sql, apps = ["areas"]) => appsOff(sql, { offAtFirst: () => false }).told([], apps);
