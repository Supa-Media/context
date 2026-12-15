import { sandboxGateOf } from "../labSandbox/policy.js";
import { inChatHome } from "../notes/chatHomeSeal.js";
import { normalizePath } from "../notes/paths.js";
import { canSee, effectiveVisibility, overrideFor, sealedCovers, visibilityOf } from "../privacy/engine.js";
import { loadPrivacyState, writesOneRule } from "../privacy/state.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";

/** Read-only permission hints for the console. The normal file save still
 * checks the current permissions and revision when a person submits an edit. */
export async function organizationPermissions({ store, session }) {
  const refused = { noteWritable: () => false, canCreate: () => false };
  if (
    !session?.actorClientId || session.workspaceKind !== "shared" ||
    !session.workspaceId || store.actor?.workspaceId !== session.workspaceId ||
    !session.actorUserId || store.actor?.userId !== session.actorUserId ||
    !["owner", "editor"].includes(session.role) || !["team", "private"].includes(session.scope) ||
    !hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE) ||
    session.helper || session.setupRead || session.texChatId || session.labSandbox || sandboxGateOf(store.env)
  ) return refused;

  const { rules, overrides, error } = await loadPrivacyState(store).catch(() => ({ error: true }));
  if (error) return refused;
  const permits = (path, exists) => {
    if (
      typeof path !== "string" || normalizePath(path) !== path || !writesOneRule(path) ||
      inChatHome(store, path) || sealedCovers(path, rules) || !canSee(path, session.scope, rules, overrides)
    ) return false;
    if (session.scope === "private") return true;
    const override = overrideFor(overrides, path);
    const visibility = exists ? effectiveVisibility(path, rules, overrides) : visibilityOf(path, rules);
    return (override === undefined || override === "team") && visibility === "team";
  };
  return {
    noteWritable: (opened) => opened?.encrypted === false && permits(opened.path, true),
    canCreate: (path) => permits(path, false),
  };
}
