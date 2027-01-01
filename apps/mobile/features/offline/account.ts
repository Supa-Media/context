/** File waiting edits by account. */

/** Where the device keeps which account used it last (`lastAccount.ts`). */
export const LAST_ACCOUNT = "context.lc.last-account";

let account: string | null = null;

export function currentAccount(): string | null {
  return account;
}

/** Set by `AccountBoundary` alone, while rendering. */
export function setCurrentAccount(next: string | null): void {
  account = next;
}

const joined = new Map<string, string>();

/** The server closed one account into another: what a screen still open files under the first belongs to the second. */
export function accountJoined(from: string, into: string): void {
  joined.set(from, into);
}

export function homeOf(id: string | null): string | null {
  return id === null ? null : (joined.get(id) ?? id);
}

/** The account id in a sign-in token (`sub` is `account|session`), or null. */
export function accountOfToken(token: string | null | undefined): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
    const id = typeof json.sub === "string" ? json.sub.split("|")[0] : undefined;
    return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const leaving = new Set<(options: { keep: boolean }) => void>();

export function onAccountLeaving(listener: (options: { keep: boolean }) => void): void {
  leaving.add(listener);
}

/** Said by every clear in `forget.ts`, before it removes anything. */
export function accountLeaving(options: { keep: boolean }): void {
  for (const listener of leaving) {
    try {
      listener(options);
    } catch {
      // One listener failing must not stop the others, or the clear that follows.
    }
  }
}

export class OtherAccountError extends Error {
  constructor() {
    super("This is filed under another account, so it waits for that account.");
    this.name = "OtherAccountError";
  }
}

export function sameAccountCheck(): () => void {
  let made = account;
  return () => {
    made ??= account;
    if (made === null || made !== account) throw new OtherAccountError();
  };
}
