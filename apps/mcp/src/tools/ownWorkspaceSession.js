/**
 * Whether a session is a person's own, in their own personal workspace: the workspace it is on is personal and the
 * role it holds there is owner. Read from the session the control plane answered for the token, never from a call's
 * arguments, and not from `store.contexts`, which leaves out a workspace that has no handle yet.
 */
export function ownWorkspaceSession(session) {
  return session?.workspaceKind === "personal" && session.role === "owner";
}
