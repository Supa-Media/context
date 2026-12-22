/**
 * The last Inbox and Asks answers, for the first drawing when Agent Mail is opened again. Held in memory for this
 * session only, under the reader and the workspace, and always replaced by the current ones: mail is not written to
 * the device from here.
 */

import type { SavedMail, SavedPort } from "../data/types";

const kept = new Map<string, SavedMail>();

export function savedFor(workspaceId: string, me: string): SavedPort {
  const key = `${workspaceId}\n${me}`;
  return { read: () => kept.get(key) ?? null, keep: (mail) => void kept.set(key, mail) };
}

/** For tests. */
export const forgetSaved = () => kept.clear();
