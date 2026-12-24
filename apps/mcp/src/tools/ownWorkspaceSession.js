import { ledgerPlace } from "../../../../packages/shared/src/texContract/chatLedger.cjs";

/**
 * Whether a session is a person's own, in their own personal workspace: the workspace it is on is personal and the
 * role it holds there is owner. Read from the session the control plane answered for the token, never from a call's
 * arguments, and not from `store.contexts`, which leaves out a workspace that has no handle yet.
 */
export function ownWorkspaceSession(session) {
  return session?.workspaceKind === "personal" && session.role === "owner";
}

/** `ledgerPlace` with that check: a group chat's place as it is, the one-to-one chat's only for its own session. */
export function sessionLedgerPlace(session) {
  const place = ledgerPlace(session);
  return place === null || place.owner.chat !== undefined || ownWorkspaceSession(session) ? place : null;
}
