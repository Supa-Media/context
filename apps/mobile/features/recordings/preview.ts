import { useSyncExternalStore } from "react";

// Ephemeral text never enters the note, the transcript store or the sync queue.
let current: { id: string; text: string } | undefined;
const listeners = new Set<() => void>();
function listen(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishPreview(id: string, text: string) {
  if (!text && current?.id !== id) return;
  current = text ? { id, text } : undefined;
  for (const listener of listeners) listener();
}
export const previewWords = { subscribe: listen, words: (id: string) => (current?.id === id ? current.text : "") };
export function useMeetingPreview(id: string) {
  return useSyncExternalStore(listen, () => previewWords.words(id), () => "");
}
