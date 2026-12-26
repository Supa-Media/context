/**
 * New notes whose words are on this device and nowhere else (SUPA-391).
 *
 * A draft with no base version is one typed into a note no save has been
 * confirmed for. Only untitled notes are read: a new note is renamed after its
 * first save, never before it.
 */
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { isUntitled } from "../console/files/untitled";
import { isBlankNewNote } from "./blankNewNote";
import { getDraft, type Draft } from "./cache";
import { parseKey } from "./keys";
import type { KeyValueStore } from "./memory";

export async function neverStoredDrafts(store: KeyValueStore, workspaceId: string): Promise<Draft[]> {
  const drafts = await draftsWithWords(store, workspaceId);
  return drafts.filter((draft) => draft.baseEtag === null && keepable(draft.path, draft.text));
}

/** Words a name must not be given over: any draft of a stored note, or a new one with something written. */
export function holdsWords(draft: Draft): boolean {
  return draft.baseEtag !== null || !isBlankNewNote(draft.path, draft.text);
}

/** Every draft on this device whose name is taken, stored note or not. */
export async function draftsWithWords(store: KeyValueStore, workspaceId: string): Promise<Draft[]> {
  const found: Draft[] = [];
  // A store that cannot list has nothing to offer; a new note is still made.
  for (const key of await store.keys().catch(() => [] as string[])) {
    const parsed = parseKey(key);
    if (parsed === null || parsed.kind !== "draft" || parsed.workspaceId !== workspaceId) continue;
    const draft = await getDraft(store, workspaceId, parsed.path);
    if (draft !== null && holdsWords(draft)) found.push(draft);
  }
  return found;
}

/** An untitled note with something written in it. */
export function keepable(path: string, text: string): boolean {
  return isUntitled(path) && isNotePath(path) && !path.endsWith(".excalidraw.md") && !isBlankNewNote(path, text);
}

/** `storeDraft`'s refusal because other words are kept under that name: nothing may be written over them. */
export class NameTaken extends Error {}
