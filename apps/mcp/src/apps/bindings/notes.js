// What each app tells the gateway's own tools about a note (`../notes.js`).
import { healthSections as areasHealth } from "../../areas/stopping.js";
import { healthSections as botsHealth } from "../../botRunner/stopping.js";
import { healthSections as organizationHealth } from "../../organization/stopping.js";
import * as projects from "../../projects/noteFacts.js";
export const noteBindings = {
  projects,
  areas: { healthSections: areasHealth },
  organization: { healthSections: organizationHealth },
  bots: { healthSections: botsHealth },
};
