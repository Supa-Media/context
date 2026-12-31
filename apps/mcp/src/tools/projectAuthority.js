import { NO_PROJECTS_APP } from "../approvals/noProjects.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { validateArguments } from "../toolArguments.js";
import { toolError, toolText } from "./results.js";
import { authoritySchema } from "./schemas/projectAuthority.js";

export const authorityPreviewEnabled = (store) => store?.env?.CONTEXT_AUTHORITY_PREVIEW === "on";
export const readsProjectAuthority = (args) => ["chart", "read", "simulate", "owed"].includes(args?.action);

export function mayCallProjectAuthority(session, args) {
  return hasScope(session, SCOPE_READ) && (readsProjectAuthority(args) || hasScope(session, SCOPE_WRITE));
}

export async function runProjectAuthority(session, store, args, { markdownReads = false } = {}) {
  const { authorityAction } = await import("../approvals/authorityAction.js");
  return authorityAction({ session, store, args, markdownReads });
}

export async function toolProjectAuthority(session, store, args) {
  if (!authorityPreviewEnabled(store)) return toolError("unknown tool: project_authority");
  if (!mayCallProjectAuthority(session, args)) return toolError("permission denied: Project authority needs the applicable workspace scope.");
  const invalid = validateArguments(authoritySchema, args);
  if (invalid) return toolError(invalid);
  try {
    return toolText(JSON.stringify(await runProjectAuthority(session, store, args)));
  } catch (error) {
    if (error?.message === NO_PROJECTS_APP) return toolError(NO_PROJECTS_APP);
    return toolError("Project authority is unavailable for this request.");
  }
}
