/** The session id a Convex Auth token names (`userId|sessionId`), or null. */
export function sessionOfToken(token: string | null | undefined): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
    const session = typeof json.sub === "string" ? json.sub.split("|")[1] : undefined;
    return session && /^[A-Za-z0-9]{8,64}$/.test(session) ? session : null;
  } catch {
    return null;
  }
}
