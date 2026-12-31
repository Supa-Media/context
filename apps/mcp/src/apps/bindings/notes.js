// What each app tells the gateway's own tools about a note (`../notes.js`).
import { healthSections } from "../../areas/stopping.js";
import * as projects from "../../projects/noteFacts.js";
export const noteBindings = {
  projects,
  areas: { healthSections },
};
