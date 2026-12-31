/** `open_project` (`packages/projects/openProject.js`), over the caller's own notes. */
import { notesAs } from "../../apps/callerNotes.js";
import { openProject } from "../../../../../packages/projects/openProject.js";
import { hasNoInbox } from "../assigneeInbox.js";

export function toolOpenProject(store, scope, rules, overrides, args, options = {}) {
  const notes = notesAs({ store, scope, rules, overrides }, { ...options, guardShrink: true });
  return openProject(notes, args?.open_project, { hasNoInbox: (name) => hasNoInbox(store, name) });
}
