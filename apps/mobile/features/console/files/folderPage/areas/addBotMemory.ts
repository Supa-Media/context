/**
 * What the Add a bot panel must not lose when the bots page is drawn again (`projects/bot-runner`): writing the new
 * bot's card reloads the folder, which can mount the page afresh, and the panel's "is added" step would vanish with
 * it. Kept per bots folder for this app session only; never a key, a code or a token (the draft's secret is blanked).
 */

import type { AddDraft } from "./runSetup";

export type AddDone = { mail: string; connected: boolean; problem: string | null };
export type AddMemory = { open: boolean; draft: AddDraft | null; done: AddDone | null };

const memory = new Map<string, AddMemory>();
const EMPTY: AddMemory = { open: false, draft: null, done: null };

export function addMemoryOf(root: string): AddMemory {
  return memory.get(root) ?? EMPTY;
}

export function rememberAdd(root: string, change: Partial<AddMemory>): void {
  const next = { ...addMemoryOf(root), ...change };
  if (next.draft !== null) next.draft = { ...next.draft, secret: "" };
  if (!next.open) memory.delete(root);
  else memory.set(root, next);
}

/** The workspace another page sent the reader to add a bot in. */
let asked: { workspaceId: string; folder?: string | undefined } | null = null;

/** Another page sends the reader to add a bot: that workspace's bots page opens on it, once. */
export const askToAddBot = (workspaceId: string, folder?: string): void => void (asked = { workspaceId, folder });
export const addBotAsked = (workspaceId: string | undefined, folder?: string): boolean =>
  asked !== null && asked.workspaceId === workspaceId && asked.folder === folder;
export const addBotAnswered = (): void => void (asked = null);
