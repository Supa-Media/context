/**
 * A computer that keeps one workspace, and may do nothing else (`docs/decisions/app-and-console/server-hosting.md`).
 * The scope only ever takes away: a grant that carries it reaches the workspace it was made at, through the hosting
 * doors alone (`keptToOne`, asked by `session.js`). Never advertised in discovery: a client that asks for everything it is
 * offered would lose the rest. Its twin is `SCOPE_HOST` in the control plane's `lib/consentScopes.ts`.
 */
export const SCOPE_HOST = "context:host";

/** The one workspace a hosting grant was made at, with the person's own, which says whose grant it is and is never hosted. */
export function keptToOne(session) {
  const workspaces = (session.workspaces ?? []).filter((row) => row.workspaceId === session.defaultWorkspaceId || (row.kind === "personal" && row.role === "owner"));
  return { ...session, workspaces };
}
