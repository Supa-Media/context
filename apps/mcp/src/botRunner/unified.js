/**
 * Pilot a bot by exact workspace id and mail name. A card edit cannot opt
 * another tenant in. Empty or missing configuration keeps the legacy path.
 */
export function unifiedInbox(env, workspaceId, bot) {
  const seats = env?.CONTEXT_UNIFIED_INBOX;
  if (typeof seats !== "string" || !workspaceId || !bot) return false;
  return seats.split(",").some((pair) => pair.trim() === `${workspaceId}:${bot}`);
}
