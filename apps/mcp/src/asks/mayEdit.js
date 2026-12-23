/**
 * Whether a session may change a note, by the rules a save of it is held to (`tools/notes/write.js`). Whoever may edit
 * the note an ask lives in may close it (`closeAsks.js`), so the page's own offer to close is judged by this too.
 */

import { effectiveVisibility } from "../privacy/engine.js";
import { hasScope, SCOPE_WRITE } from "../session.js";

export function mayEditNote(store, session, { rules, overrides }, path) {
  if (!hasScope(session, SCOPE_WRITE)) return false;
  if (typeof store?.readOnlyAt === "function" && store.readOnlyAt(path)) return false;
  return session.scope === "private" || effectiveVisibility(path, rules, overrides) === "team";
}
