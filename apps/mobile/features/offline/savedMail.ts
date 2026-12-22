/**
 * The last Inbox, Team and Asks answers, for Agent Mail's first drawing when it opens again or the page reloads
 * (SUPA-290). Who the chats are with and what the asks are called: never a message's words, or a piece of one.
 *
 * Kept as the side panel's tree is (`serverTree.ts`), since a browser keeps no copy of a workspace: in memory and in
 * this tab's `sessionStorage`, never on the device. It ends with the tab and is cleared at sign-out and when a
 * workspace is left (`forget.ts`). Filed under the reader and their clearance, so a changed role never draws what was
 * read at another, and nothing asked for before a sign-out is kept after it. The current answers always replace it.
 *
 * `T` is the page's own shape (`agentMail/data/types.ts`), which checks what it reads back.
 */

import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";

const PREFIX = "context.lc.mail.v1:";
const memory = new Map<string, unknown>();

function tab(): Storage | null {
  try {
    return (globalThis as { sessionStorage?: Storage }).sessionStorage ?? null;
  } catch {
    // A browser blocking site data throws on the property itself.
    return null;
  }
}

export interface SavedMailCopy<T> {
  read(): T | null;
  keep(mail: T): void;
}

export function savedMailCopy<T>(workspaceId: string, scope: CacheScope, me: string): SavedMailCopy<T> {
  const key = `${PREFIX}${workspaceId}:${scope}:${me}`;
  const epoch = currentEpoch();
  return {
    read: () => {
      if (memory.has(key)) return memory.get(key) as T;
      try {
        return JSON.parse(tab()?.getItem(key) ?? "null") as T | null;
      } catch {
        return null;
      }
    },
    keep: (mail) => {
      if (currentEpoch() !== epoch) return;
      memory.set(key, mail);
      try {
        tab()?.setItem(key, JSON.stringify(mail));
      } catch {
        // Full: an older copy left behind would be drawn after a reload in place of this one.
        tab()?.removeItem(key);
      }
    },
  };
}

function forget(taken: (key: string) => boolean): void {
  for (const key of [...memory.keys()]) if (taken(key)) memory.delete(key);
  try {
    const storage = tab();
    if (storage === null) return;
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(PREFIX) && taken(key)) storage.removeItem(key);
    }
  } catch {
    // Blocked storage held nothing to forget.
  }
}
const isOf = (workspaceId: string) => (key: string) => key.startsWith(`${PREFIX}${workspaceId}:`);

/** Sign-out: every copy. */
export const forgetSavedMail = (): void => forget(() => true);
/** Leaving a workspace: its copies, whoever read them. */
export const forgetSavedMailOf = (workspaceId: string): void => forget(isOf(workspaceId));
/** Copies of any workspace this person is no longer in. */
export const forgetSavedMailExcept = (known: readonly string[]): void => forget((key) => !known.some((id) => isOf(id)(key)));
