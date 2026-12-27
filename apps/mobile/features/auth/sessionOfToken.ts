/** One half of the subject a Convex Auth token carries (`userId|sessionId`), or null. */
function subjectPart(token: string | null | undefined, part: 0 | 1): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
    const value = typeof json.sub === "string" ? json.sub.split("|")[part] : undefined;
    return value && /^[A-Za-z0-9]{8,64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** The session id a Convex Auth token names, or null. */
export function sessionOfToken(token: string | null | undefined): string | null {
  return subjectPart(token, 1);
}

/** The account id a Convex Auth token names, or null. */
export function accountOfToken(token: string | null | undefined): string | null {
  return subjectPart(token, 0);
}
