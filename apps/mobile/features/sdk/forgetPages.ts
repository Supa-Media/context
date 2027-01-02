/** Empties what open pages were last drawn from (`pageMemory.ts`). Apart from it, so forgetting loads no page. */
const held = new Set<() => void>();

export function onForgetPages(clear: () => void): () => void {
  held.add(clear);
  return () => void held.delete(clear);
}

export function forgetPages(): void {
  for (const clear of held) clear();
}
