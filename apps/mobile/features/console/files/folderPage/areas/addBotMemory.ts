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

let asked = false;

/** Another page sends the reader to add a bot: the bots page opens on it, once. */
export function askToAddBot(): void {
  asked = true;
}
export const addBotAsked = (): boolean => asked;
export const addBotAnswered = (): void => void (asked = false);
