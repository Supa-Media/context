/**
 * The control plane's own "no": the workspace is not this person's any more,
 * or their role grants nothing. Unlike a socket close or a gateway 401 — which
 * a rotated or expired token also produces — this is an answer about
 * membership, and retrying or refreshing cannot change it. `NOT_AUTHENTICATED`
 * is deliberately absent: a Convex session between token refreshes says it
 * too, and signing out unmounts every consumer anyway.
 */
const DEFINITIVE_REFUSALS = new Set(["WORKSPACE_NOT_FOUND", "NO_SCOPES_GRANTED"]);

export function isDefinitiveGrantRefusal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== "object") return false;
  const code = (data as { code?: unknown }).code;
  return typeof code === "string" && DEFINITIVE_REFUSALS.has(code);
}
