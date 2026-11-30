/**
 * Whether a call's `context` names the caller's own account, for the tools that only ever act as the person from
 * their own connected accounts: an email, a Google Chat message, a calendar change, a forward rule. Each always goes
 * through the session's own grant (`http/routing.js`), never the addressed one, so a context naming the caller's own
 * personal workspace is a no-op, and accepting it changes nothing that is sent.
 *
 * Tex passes `context` because every other tool takes one: "Not sent: send_email takes no context" (2026-11) cost the
 * person a second call for nothing. Any other workspace is still refused: a shared one, or somebody else's personal
 * one, is never the account these act as.
 */
export function namesOwnAccount(session, target) {
  if (target === session || target?.workspaceId === session?.workspaceId) return true;
  // `session.js` `sessionForContext`: the addressed workspace's kind and the caller's role there. A personal
  // workspace's only owner is its person; a group chat's asker reaches their own as `askerOwn`.
  return target?.workspaceKind === "personal" && (target.role === "owner" || target.askerOwn === true);
}

/**
 * Where an own-account tool's call runs (`tools/session.js`): with a context naming the caller's own account, on the
 * connection's own session and store, as with none, since only that store carries the person's Gmail, calendar and
 * Chat. Any other call, or any other context, keeps what it addressed.
 */
export function ownAccountRoute(ownAccountTool, { session, store, target, targetStore }) {
  if (ownAccountTool && target !== session && namesOwnAccount(session, target)) return { target: session, targetStore: store };
  return { target, targetStore };
}
