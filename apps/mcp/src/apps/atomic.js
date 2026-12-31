// Host-only capabilities. Callers establish visibility first. Each operation
// commits conditionally once and returns the actual store receipt. A lost
// response must never be interpreted as permission to write unconditionally.
import { replaceNoteText } from "../tools/notes/replaceInObject.js";
import { GROUP_SCOPE_PATTERN } from "../privacy/engine.js";

export function conditionalNotes(store, app) {
  if (!app?.permissions?.includes("notes.write") || !app.id) throw new TypeError("Missing note write capability");
  return Object.freeze({
    create(path, text, tier) {
      if (typeof tier !== "string" || (!["private", "team"].includes(tier) && !GROUP_SCOPE_PATTERN.test(tier))) throw new TypeError("Expected a visibility");
      return store.put(path, text, { onlyIf: { absent: true }, tier });
    },
    replace(path, expectedEtag, text) {
      if (typeof expectedEtag !== "string" || !expectedEtag.trim()) throw new TypeError("Expected a note version");
      return replaceNoteText(store, path, { expectedEtag, text, onlyCurrent: true, maintenanceApp: app.id });
    },
  });
}
