import type { PickedFile } from "./appChatFiles";

/**
 * What somebody has half written to Tex, by workspace. On a phone Tex is a page of Mail that goes when it is left, and
 * the words, pictures and files in its box must still be there on the way back (UI guide, section 11: the app never
 * loses what you typed). In memory only, and forgotten on sign-out (`offline/forget.ts`).
 */
export interface TexDraft {
  readonly text: string;
  readonly pictures: readonly Blob[];
  readonly files: readonly PickedFile[];
}

const EMPTY: TexDraft = { text: "", pictures: [], files: [] };
const drafts = new Map<string, TexDraft>();

export const texDraft = (key: string | undefined): TexDraft => (key === undefined ? EMPTY : (drafts.get(key) ?? EMPTY));

export function keepTexDraft(key: string, draft: TexDraft): void {
  if (draft.text === "" && draft.pictures.length + draft.files.length === 0) drafts.delete(key);
  else drafts.set(key, draft);
}

/** All of them, or the one of a workspace somebody has left. */
export function forgetTexDrafts(key?: string): void {
  if (key === undefined) drafts.clear();
  else drafts.delete(key);
}
