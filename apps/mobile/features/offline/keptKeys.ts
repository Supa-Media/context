import { isOwnTyping, parseKey } from "./keys";

const OTHER_KEPT = ["context.lc.meetings\u001f", "context.feedback.queue.v1"];

/** Whether a key can hold the only copy of what somebody wrote. */
export function isKept(key: string): boolean {
  const parsed = parseKey(key);
  if (parsed !== null) return isOwnTyping(parsed.kind);
  return OTHER_KEPT.some((prefix) => key.startsWith(prefix));
}

/** Not under `keys.ts`'s namespace, and holds a time and nothing else, so a sign-out can leave it. */
export const MARKER = "context.lc.native-copy.v1";

export interface Marker {
  at: number;
  /**
   * Everything the app held was in `localStorage` when this was written. So a
   * row older than this that `localStorage` lacks was removed. Without it, the
   * row may be words that were never put back.
   */
  settled?: true;
}

export type Local = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export function readMarker(storage: Local): Marker | null {
  try {
    const value = JSON.parse(storage.getItem(MARKER) ?? "null") as Marker | null;
    return typeof value?.at === "number" ? value : null;
  } catch {
    return null;
  }
}
