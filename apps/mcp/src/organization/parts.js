/**
 * What Organization does for approvals and the decision grants (`apps/parts.js`), which ask for it by name and import none of
 * it: the positions as a reader sees them, where each bot position's card is, and the simulator.
 */

export { organizationFiles } from "./organizationFiles.js";
export { positionCards } from "./positionCards.js";
export { positionsFromNotes } from "./positionsFromNotes.js";
export { simulateOrganization } from "./orgSim/action.js";
