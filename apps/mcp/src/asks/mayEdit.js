/**
 * Whether a session may change a note, by the rules a save of it is held to (`tools/notes/write.js`). Whoever may edit
 * the note an ask lives in may close it (`closeAsks.js`), so the page's own offer to close is judged by this too.
 */

import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { hasScope, SCOPE_WRITE } from "../session.js";

export function mayEditNote(store, session, { rules, overrides }, path) {
  if (!hasScope(session, SCOPE_WRITE)) return false;
  if (typeof store?.readOnlyAt === "function" && store.readOnlyAt(path)) return false;
  const tier = effectiveVisibility(path, rules, overrides);
  // `private` and seen at the team tier is a bot's own folder, which its run may write (`tools/notes/write.js` `ownPrivate`).
  return session.scope === "private" || tier === "team" || (tier === "private" && canSee(path, session.scope, rules, overrides, session.grantedGroups));
}
