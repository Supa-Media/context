/** `project_ids` (`packages/projects/numberProjects.js`), over the caller's own notes and this workspace's bounded passes. */
import { notesAs } from "../../apps/callerNotes.js";
import { numberProjects } from "../../../../../packages/projects/numberProjects.js";
import { fillLifecyclesPage } from "../lifecycleOnCreate.js";
import { fillProjectIdsPage } from "../projectIds.js";

export function toolProjectIds(store, scope, args, rules, overrides) {
  return numberProjects(args, {
    notes: notesAs({ store, scope, rules, overrides }, { maintenanceApp: "projects" }),
    owner: scope === "private",
    numberPage: (asked) => fillProjectIdsPage(store, { ...asked, access: { scope, rules, overrides } }),
    lifecyclePage: (asked) => fillLifecyclesPage(store, { ...asked, rules, overrides }),
  });
}
